using System.Collections.Concurrent;
using System.Text.Json;

namespace PocketFiles.NativeHost;

/// <summary>
/// Streams directory entries in bounded pages. The previous implementation
/// enumerated and sorted the entire directory before returning page one, which
/// could exceed the extension's native-message timeout on large directories.
/// Each cursor now owns a lazy enumerator for the lifetime of the native host.
/// </summary>
internal static class DirectoryListingManager
{
    private const int DefaultPageSize = 100;
    private const int MaxPageSize = 250;
    private const int MaxDirectoryEntries = 100_000;
    private const int MaxRawEntriesPerPage = 5_000;
    private const int MaxActiveSessions = 32;
    private static readonly TimeSpan SessionLifetime = TimeSpan.FromMinutes(15);
    private static readonly ConcurrentDictionary<string, DirectoryPageSession> Sessions = new(StringComparer.Ordinal);

    public static object ListDirectory(JsonElement parameters)
    {
        string rootId = GetRequiredString(parameters, "rootId");
        string relativePath = GetOptionalString(parameters, "relativePath") ?? string.Empty;
        string normalizedPath = NormalizeRelativePath(relativePath);
        int limit = GetOptionalInt(parameters, "limit", DefaultPageSize, 1, MaxPageSize);
        string? cursor = GetOptionalString(parameters, "cursor");

        RootEntry root = RootManager.Get(rootId);
        string directoryPath = ApprovedPathResolver.ResolveDirectory(root, normalizedPath);

        DirectoryPageSession session;
        if (string.IsNullOrWhiteSpace(cursor))
        {
            RemoveSessionsForDirectory(root.Id, normalizedPath);
            PurgeExpiredSessions();
            EnsureSessionCapacity();

            string token = Guid.NewGuid().ToString("N");
            try
            {
                var enumerator = Directory.EnumerateFileSystemEntries(directoryPath).GetEnumerator();
                session = new DirectoryPageSession(token, root.Id, normalizedPath, directoryPath, enumerator);
                if (!Sessions.TryAdd(token, session))
                {
                    session.Dispose();
                    throw new NativeHostException("directory_session_failed", "PocketFiles could not start reading this folder.");
                }
            }
            catch (UnauthorizedAccessException)
            {
                throw new NativeHostException("access_denied", "Windows denied access to this folder.");
            }
            catch (DirectoryNotFoundException)
            {
                throw new NativeHostException("directory_not_found", "This folder no longer exists.");
            }
            catch (IOException)
            {
                throw new NativeHostException("directory_read_failed", "Windows could not start reading this folder.");
            }
        }
        else
        {
            if (!Sessions.TryGetValue(cursor, out DirectoryPageSession? existingSession) || existingSession is null)
                throw new NativeHostException("directory_cursor_expired", "This directory page session expired. Refresh the folder and try again.");
            session = existingSession;
            if (DateTime.UtcNow - session.LastAccessUtc > SessionLifetime)
            {
                RemoveAndDispose(cursor);
                throw new NativeHostException("directory_cursor_expired", "This directory page session expired. Refresh the folder and try again.");
            }
            if (!string.Equals(session.RootId, root.Id, StringComparison.OrdinalIgnoreCase) ||
                !string.Equals(session.RelativePath, normalizedPath, StringComparison.OrdinalIgnoreCase))
                throw new NativeHostException("directory_cursor_mismatch", "This page cursor belongs to a different folder. Refresh the folder and try again.");
        }

        try
        {
            lock (session.Sync)
            {
                session.LastAccessUtc = DateTime.UtcNow;
                var page = new List<DirectoryItem>(limit);
                int inspected = 0;
                bool ended = false;

                while (page.Count < limit && inspected < MaxRawEntriesPerPage)
                {
                    DirectoryItem? item;
                    if (session.PendingItem is not null)
                    {
                        item = session.PendingItem;
                        session.PendingItem = null;
                    }
                    else
                    {
                        item = ReadNextValidItem(session, ref inspected, out ended);
                        if (ended) break;
                        if (item is null) break; // Per-page inspection budget exhausted.
                    }

                    page.Add(item);
                    session.ReturnedCount++;
                }

                bool hasMore = false;
                if (!ended && page.Count == limit)
                {
                    DirectoryItem? lookAhead = ReadNextValidItem(session, ref inspected, out ended);
                    if (lookAhead is not null)
                    {
                        session.PendingItem = lookAhead;
                        hasMore = true;
                    }
                    else if (!ended)
                    {
                        // A page can contain no more visible entries within the
                        // current raw-entry budget. Keep the cursor alive so the
                        // next request can continue scanning from this position.
                        hasMore = true;
                    }
                }
                else if (!ended && inspected >= MaxRawEntriesPerPage)
                {
                    hasMore = true;
                }

                if (ended)
                {
                    RemoveAndDispose(session.Token);
                    hasMore = false;
                }

                return new
                {
                    rootId = root.Id,
                    relativePath = normalizedPath,
                    entries = page,
                    totalCount = session.ReturnedCount,
                    totalCountKnown = !hasMore,
                    nextCursor = hasMore ? session.Token : null,
                    hasMore
                };
            }
        }
        catch (NativeHostException)
        {
            RemoveAndDispose(session.Token);
            throw;
        }
        catch (UnauthorizedAccessException)
        {
            RemoveAndDispose(session.Token);
            throw new NativeHostException("access_denied", "Windows denied access while reading this folder.");
        }
        catch (DirectoryNotFoundException)
        {
            RemoveAndDispose(session.Token);
            throw new NativeHostException("directory_not_found", "This folder no longer exists.");
        }
        catch (IOException)
        {
            RemoveAndDispose(session.Token);
            throw new NativeHostException("directory_read_failed", "Windows could not continue reading this folder.");
        }
    }

    public static object CloseCursor(JsonElement parameters)
    {
        string? cursor = GetOptionalString(parameters, "cursor");
        if (string.IsNullOrWhiteSpace(cursor)) return new { closed = false };
        return new { closed = RemoveAndDispose(cursor) };
    }

    private static DirectoryItem? ReadNextValidItem(DirectoryPageSession session, ref int inspected, out bool ended)
    {
        ended = false;
        while (inspected < MaxRawEntriesPerPage)
        {
            bool moved;
            try
            {
                moved = session.Enumerator.MoveNext();
            }
            catch (UnauthorizedAccessException)
            {
                throw;
            }
            catch (DirectoryNotFoundException)
            {
                throw;
            }
            catch (IOException)
            {
                throw;
            }

            if (!moved)
            {
                ended = true;
                return null;
            }

            inspected++;
            session.RawEntriesVisited++;
            if (session.RawEntriesVisited > MaxDirectoryEntries * 4L)
                throw new NativeHostException("directory_too_large", "This folder contains too many filesystem entries to browse safely. Open a narrower folder.");

            string itemPath = session.Enumerator.Current;
            DirectoryItem? item = TryCreateDirectoryItem(itemPath, session.RelativePath);
            if (item is null) continue;

            session.ValidEntriesSeen++;
            if (session.ValidEntriesSeen > MaxDirectoryEntries)
                throw new NativeHostException("directory_too_large", $"This folder contains more than {MaxDirectoryEntries:N0} entries. Open a narrower folder to continue.");
            return item;
        }

        return null;
    }

    private static DirectoryItem? TryCreateDirectoryItem(string itemPath, string relativePath)
    {
        try
        {
            FileAttributes attributes = File.GetAttributes(itemPath);
            bool isDirectory = (attributes & FileAttributes.Directory) != 0;
            bool isReparsePoint = (attributes & FileAttributes.ReparsePoint) != 0;
            string name = Path.GetFileName(Path.TrimEndingDirectorySeparator(itemPath));
            if (string.IsNullOrEmpty(name) || name.StartsWith(".pocketfiles-upload-", StringComparison.OrdinalIgnoreCase))
                return null;

            long? size = null;
            long modified = 0;
            try
            {
                DateTime lastWrite = isDirectory
                    ? Directory.GetLastWriteTimeUtc(itemPath)
                    : File.GetLastWriteTimeUtc(itemPath);
                modified = new DateTimeOffset(DateTime.SpecifyKind(lastWrite, DateTimeKind.Utc)).ToUnixTimeMilliseconds();
                if (!isDirectory && !isReparsePoint) size = new FileInfo(itemPath).Length;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { }

            string childRelativePath = string.IsNullOrEmpty(relativePath)
                ? name
                : relativePath.TrimEnd('/', '\\') + "/" + name;

            return new DirectoryItem(
                name,
                isDirectory ? "directory" : "file",
                childRelativePath.Replace('\\', '/'),
                size,
                modified,
                isReparsePoint);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            // Entries can disappear or become inaccessible while the user browses.
            // Skip that entry without failing the rest of the directory page.
            return null;
        }
    }

    private static void RemoveSessionsForDirectory(string rootId, string relativePath)
    {
        foreach (var pair in Sessions)
        {
            if (string.Equals(pair.Value.RootId, rootId, StringComparison.OrdinalIgnoreCase) &&
                string.Equals(pair.Value.RelativePath, relativePath, StringComparison.OrdinalIgnoreCase))
                RemoveAndDispose(pair.Key);
        }
    }

    private static void PurgeExpiredSessions()
    {
        DateTime cutoff = DateTime.UtcNow - SessionLifetime;
        foreach (var pair in Sessions)
        {
            if (pair.Value.LastAccessUtc < cutoff) RemoveAndDispose(pair.Key);
        }
    }

    private static void EnsureSessionCapacity()
    {
        while (Sessions.Count >= MaxActiveSessions)
        {
            var oldest = Sessions.OrderBy(pair => pair.Value.LastAccessUtc).FirstOrDefault();
            if (string.IsNullOrEmpty(oldest.Key)) break;
            RemoveAndDispose(oldest.Key);
        }
    }

    private static bool RemoveAndDispose(string token)
    {
        if (!Sessions.TryRemove(token, out DirectoryPageSession? session)) return false;
        lock (session.Sync) session.Dispose();
        return true;
    }

    private static string NormalizeRelativePath(string path)
    {
        string normalized = (path ?? string.Empty).Replace('\\', '/').Trim('/');
        if (normalized.Split('/', StringSplitOptions.RemoveEmptyEntries).Any(part => part is "." or ".." || part.Contains(':') || part.Contains('\0')))
            throw new NativeHostException("invalid_relative_path", "Only safe paths relative to the approved folder are accepted.");
        return normalized;
    }

    private static string GetRequiredString(JsonElement parameters, string name)
    {
        string? value = GetOptionalString(parameters, name);
        if (string.IsNullOrWhiteSpace(value))
            throw new NativeHostException("invalid_request", $"The '{name}' parameter is required.");
        return value;
    }

    private static string? GetOptionalString(JsonElement parameters, string name)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out JsonElement value)) return null;
        return value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    }

    private static int GetOptionalInt(JsonElement parameters, string name, int fallback, int minimum, int maximum)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out JsonElement value)) return fallback;
        if (!value.TryGetInt32(out int parsed) || parsed < minimum || parsed > maximum)
            throw new NativeHostException("invalid_request", $"The '{name}' parameter is outside the allowed range.");
        return parsed;
    }

    private sealed record DirectoryItem(
        string Name,
        string Kind,
        string Path,
        long? Size,
        long Modified,
        bool IsReparsePoint);

    private sealed class DirectoryPageSession : IDisposable
    {
        public DirectoryPageSession(string token, string rootId, string relativePath, string directoryPath, IEnumerator<string> enumerator)
        {
            Token = token;
            RootId = rootId;
            RelativePath = relativePath;
            DirectoryPath = directoryPath;
            Enumerator = enumerator;
            LastAccessUtc = DateTime.UtcNow;
        }

        public object Sync { get; } = new();
        public string Token { get; }
        public string RootId { get; }
        public string RelativePath { get; }
        public string DirectoryPath { get; }
        public IEnumerator<string> Enumerator { get; }
        public DateTime LastAccessUtc { get; set; }
        public int ReturnedCount { get; set; }
        public long RawEntriesVisited { get; set; }
        public int ValidEntriesSeen { get; set; }
        public DirectoryItem? PendingItem { get; set; }

        public void Dispose() => Enumerator.Dispose();
    }
}
