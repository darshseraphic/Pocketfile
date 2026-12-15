using System.Data;
using System.Data.OleDb;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace PocketFiles.NativeHost;

internal sealed record WindowsSearchItem(
    string Name,
    string Path,
    string Kind,
    long? Size,
    long Modified,
    string? Url);

internal sealed record WindowsSearchPage(
    IReadOnlyList<WindowsSearchItem> Results,
    int Offset,
    int Limit,
    bool HasMore,
    int MaximumResults,
    string SearchSource,
    string Mode);

/// <summary>
/// Queries the user's Windows Search SystemIndex catalogue. Filename searches
/// can additionally use a bounded, on-demand filesystem walk for exact-looking
/// names that Windows Search does not index. No persistent PocketFiles search
/// catalogue is created.
/// </summary>
internal static class WindowsSearchClient
{
    private const int AdvancedQuerySyntax = 1;
    private const int DefaultPageSize = 100;
    private const int MaxPageSize = 100;
    private const int MaxSearchResults = 5000;
    private const int QueryTimeoutSeconds = 45;
    private const string SelectColumns =
        "System.ItemNameDisplay, System.FileName, System.ItemUrl, " +
        "System.ItemPathDisplay, System.Size, System.DateModified";

    private const int MaxLiveScanEntries = 500_000;
    private static readonly TimeSpan MaxLiveScanDuration = TimeSpan.FromSeconds(30);

    public static WindowsSearchPage Search(JsonElement parameters, CancellationToken cancellationToken)
    {
        string searchId = GetRequiredString(parameters, "searchId");
        string rootId = GetRequiredString(parameters, "rootId");
        string query = GetRequiredString(parameters, "query").Trim();
        string mode = GetOptionalString(parameters, "mode") ?? "filename";
        int offset = GetOptionalInt(parameters, "offset", 0, 0, MaxSearchResults - 1);
        int limit = GetOptionalInt(parameters, "limit", DefaultPageSize, 1, MaxPageSize);

        if (searchId.Length > 128)
            throw new NativeHostException("invalid_request", "The search request ID is too long.");
        if (query.Length > 256)
            throw new NativeHostException("query_too_long", "Search queries are limited to 256 characters.");
        if (mode is not ("filename" or "content"))
            throw new NativeHostException("invalid_search_mode", "Choose filename or indexed-content search.");
        if (offset >= MaxSearchResults)
            return new WindowsSearchPage(Array.Empty<WindowsSearchItem>(), offset, limit, false,
                MaxSearchResults, "windows-search", mode);

        RootEntry root = RootManager.Get(rootId);
        cancellationToken.ThrowIfCancellationRequested();

        var indexedRows = new List<WindowsSearchItem>(Math.Min(MaxSearchResults, offset + limit + 1));
        bool windowsSearchAvailable = true;
        // Exact-looking names such as project.nuget.cache are often excluded from
        // Windows Search or live under build folders that are not indexed. For
        // those queries, retain enough index rows to merge a complete first 5,000.
        bool filenameLikeQuery = mode == "filename" && IsFilenameLikeQuery(query);
        int indexResultLimit = filenameLikeQuery
            ? MaxSearchResults
            : Math.Min(MaxSearchResults, offset + limit + 1);

        try
        {
            (string connectionString, string sql) = BuildQuery(query, mode, root.Path, indexResultLimit);
            using var connection = new OleDbConnection(connectionString);
            connection.Open();
            using var command = new OleDbCommand(sql, connection)
            {
                CommandType = CommandType.Text,
                CommandTimeout = QueryTimeoutSeconds
            };

            // ExecuteReader is synchronous for this provider. The host runs it
            // on a worker task, and Cancel() is issued when the browser cancels
            // its search request.
            using CancellationTokenRegistration registration = cancellationToken.Register(
                static state =>
                {
                    try { ((OleDbCommand)state!).Cancel(); }
                    catch (Exception) { /* Cancellation is best-effort at provider level. */ }
                }, command);

            using OleDbDataReader reader = command.ExecuteReader(CommandBehavior.SequentialAccess);
            while (reader.Read())
            {
                cancellationToken.ThrowIfCancellationRequested();
                WindowsSearchItem? item = MapRow(reader, root);
                if (item is not null) indexedRows.Add(item);
                if (indexedRows.Count >= indexResultLimit) break;
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (OleDbException ex) when (cancellationToken.IsCancellationRequested)
        {
            throw new OperationCanceledException("Windows Search query cancelled.", ex, cancellationToken);
        }
        catch (OleDbException ex)
        {
            Console.Error.WriteLine($"PocketFiles Windows Search OLE DB error: {ex}");
            if (mode == "content") throw CreateSearchUnavailableException();
            windowsSearchAvailable = false;
        }
        catch (COMException ex)
        {
            Console.Error.WriteLine($"PocketFiles Windows Search COM error: {ex}");
            if (mode == "content") throw CreateSearchUnavailableException();
            windowsSearchAvailable = false;
        }
        catch (NativeHostException ex) when (ex.Code == "windows_search_unavailable" && mode == "filename")
        {
            // Filename search can still work against the approved live folder if
            // the Windows Search service/provider is unavailable.
            windowsSearchAvailable = false;
        }
        catch (InvalidOperationException ex) when (cancellationToken.IsCancellationRequested)
        {
            throw new OperationCanceledException("Windows Search query cancelled.", ex, cancellationToken);
        }
        catch (InvalidOperationException ex)
        {
            Console.Error.WriteLine($"PocketFiles Windows Search provider error: {ex}");
            if (mode == "content") throw CreateSearchUnavailableException();
            windowsSearchAvailable = false;
        }

        cancellationToken.ThrowIfCancellationRequested();
        bool shouldRunLiveFallback = mode == "filename" &&
            (!windowsSearchAvailable || indexedRows.Count == 0 || filenameLikeQuery);
        bool liveScanPartial = false;
        string searchSource = "windows-search";
        var mergedRows = new Dictionary<string, WindowsSearchItem>(StringComparer.OrdinalIgnoreCase);
        foreach (WindowsSearchItem item in indexedRows)
            mergedRows[item.Path] = item;

        if (shouldRunLiveFallback)
        {
            (List<WindowsSearchItem> liveRows, bool partial) = SearchFileSystem(root, query, cancellationToken);
            liveScanPartial = partial;
            foreach (WindowsSearchItem item in liveRows)
                mergedRows[item.Path] = item; // Live metadata wins over potentially stale index metadata.

            searchSource = indexedRows.Count == 0
                ? "filesystem-fallback"
                : "windows-search+filesystem";
            if (!windowsSearchAvailable && indexedRows.Count == 0)
                searchSource = "filesystem-fallback";
            if (liveScanPartial) searchSource += "-partial";
        }

        List<WindowsSearchItem> rows = mergedRows.Values
            .OrderBy(item => item.Name, StringComparer.OrdinalIgnoreCase)
            .ThenBy(item => item.Path, StringComparer.OrdinalIgnoreCase)
            .Take(MaxSearchResults)
            .ToList();

        bool hasMore = rows.Count > offset + limit;
        WindowsSearchItem[] page = rows.Skip(offset).Take(limit).ToArray();
        return new WindowsSearchPage(page, offset, limit, hasMore,
            MaxSearchResults, searchSource, mode);
    }

    private static bool IsFilenameLikeQuery(string query) =>
        query.Contains(".", StringComparison.Ordinal) ||
        query.Contains("\\\\", StringComparison.Ordinal) ||
        query.Contains("/", StringComparison.Ordinal);

    /// <summary>
    /// Performs a bounded, on-demand filename scan only within the user-approved
    /// root. This is not a persistent PocketFiles index: it is a live fallback
    /// for exact-looking names that Windows Search may omit because a location
    /// is not indexed (for example, build output folders such as obj/).
    /// Reparse points are never followed.
    /// </summary>
    private static (List<WindowsSearchItem> Results, bool Partial) SearchFileSystem(
        RootEntry root, string query, CancellationToken cancellationToken)
    {
        var results = new List<WindowsSearchItem>();
        // Breadth-first traversal reaches shallow build folders such as obj/ even
        // when an unrelated sibling contains a very deep dependency tree.
        var pendingDirectories = new Queue<string>();
        string rootPath = Path.GetFullPath(root.Path);
        pendingDirectories.Enqueue(rootPath);
        int visitedEntries = 0;
        bool partial = false;
        var stopwatch = System.Diagnostics.Stopwatch.StartNew();

        while (pendingDirectories.Count > 0)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (visitedEntries >= MaxLiveScanEntries || stopwatch.Elapsed >= MaxLiveScanDuration)
            {
                partial = true;
                break;
            }

            string directoryPath = pendingDirectories.Dequeue();
            if (!IsWithinRoot(rootPath, directoryPath)) continue;

            try
            {
                FileAttributes directoryAttributes = File.GetAttributes(directoryPath);
                if ((directoryAttributes & FileAttributes.Directory) == 0 ||
                    (directoryAttributes & FileAttributes.ReparsePoint) != 0)
                    continue;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                continue;
            }

            IEnumerable<string> entries;
            try { entries = Directory.EnumerateFileSystemEntries(directoryPath); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                continue;
            }

            try
            {
                foreach (string entryPath in entries)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    if (visitedEntries >= MaxLiveScanEntries || stopwatch.Elapsed >= MaxLiveScanDuration)
                    {
                        partial = true;
                        break;
                    }
                    visitedEntries++;

                    FileAttributes attributes;
                    try { attributes = File.GetAttributes(entryPath); }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
                    {
                        continue;
                    }

                    // Do not return or recurse through symbolic links, junctions,
                    // mount points, or other reparse points.
                    if ((attributes & FileAttributes.ReparsePoint) != 0) continue;

                    bool isDirectory = (attributes & FileAttributes.Directory) != 0;
                    string name = Path.GetFileName(Path.TrimEndingDirectorySeparator(entryPath));
                    if (name.Contains(query, StringComparison.OrdinalIgnoreCase))
                    {
                        string fullPath;
                        try { fullPath = Path.GetFullPath(entryPath); }
                        catch (Exception ex) when (ex is ArgumentException or IOException or NotSupportedException) { continue; }
                        if (!IsWithinRoot(rootPath, fullPath)) continue;

                        string relativePath = Path.GetRelativePath(rootPath, fullPath)
                            .Replace(Path.DirectorySeparatorChar, '/');
                        if (Path.AltDirectorySeparatorChar != Path.DirectorySeparatorChar)
                            relativePath = relativePath.Replace(Path.AltDirectorySeparatorChar, '/');

                        long? size = null;
                        long modified = 0;
                        try
                        {
                            DateTime lastWrite = isDirectory
                                ? Directory.GetLastWriteTimeUtc(fullPath)
                                : File.GetLastWriteTimeUtc(fullPath);
                            modified = new DateTimeOffset(DateTime.SpecifyKind(lastWrite, DateTimeKind.Utc)).ToUnixTimeMilliseconds();
                            if (!isDirectory) size = new FileInfo(fullPath).Length;
                        }
                        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException) { }

                        results.Add(new WindowsSearchItem(name, relativePath,
                            isDirectory ? "directory" : "file", isDirectory ? null : size, modified, null));
                        if (results.Count >= MaxSearchResults)
                        {
                            partial = true;
                            break;
                        }
                    }

                    if (isDirectory) pendingDirectories.Enqueue(entryPath);
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                // Continue with sibling directories when one directory changes or
                // becomes inaccessible during the scan.
            }

            if (partial) break;
        }

        cancellationToken.ThrowIfCancellationRequested();
        return (results, partial);
    }

    private static (string ConnectionString, string Sql) BuildQuery(
        string query, string mode, string rootPath, int maxResults)
    {
        object? managerObject = null;
        object? catalogObject = null;
        object? helperObject = null;
        try
        {
            managerObject = new CSearchManager();
            var manager = (ISearchManager)managerObject;
            CheckHResult(manager.GetCatalog("SystemIndex", out ISearchCatalogManager catalog));
            catalogObject = catalog;
            CheckHResult(catalog.GetQueryHelper(out ISearchQueryHelper helper));
            helperObject = helper;

            CheckHResult(helper.PutQuerySyntax(AdvancedQuerySyntax));
            string searchProperties = mode == "content"
                ? "System.FileName, System.ItemNameDisplay, System.Search.Contents"
                : "System.FileName, System.ItemNameDisplay";
            CheckHResult(helper.PutQueryContentProperties(searchProperties));
            CheckHResult(helper.PutQuerySelectColumns(SelectColumns));
            CheckHResult(helper.PutQuerySorting("System.ItemNameDisplay ASC, System.ItemUrl ASC"));
            CheckHResult(helper.PutQueryWhereRestrictions($"AND SCOPE='{ToSearchScope(rootPath)}'"));
            CheckHResult(helper.PutQueryMaxResults(maxResults));
            CheckHResult(helper.GetConnectionString(out IntPtr connectionStringPointer));
            string connectionString;
            try { connectionString = Marshal.PtrToStringUni(connectionStringPointer) ?? string.Empty; }
            finally { if (connectionStringPointer != IntPtr.Zero) Marshal.FreeCoTaskMem(connectionStringPointer); }

            CheckHResult(helper.GenerateSqlFromUserQuery(query, out IntPtr sqlPointer));
            string sql;
            try { sql = Marshal.PtrToStringUni(sqlPointer) ?? string.Empty; }
            finally { if (sqlPointer != IntPtr.Zero) Marshal.FreeCoTaskMem(sqlPointer); }

            if (string.IsNullOrWhiteSpace(connectionString) || string.IsNullOrWhiteSpace(sql))
                throw CreateSearchUnavailableException();
            return (connectionString, sql);
        }
        finally
        {
            ReleaseComObject(helperObject);
            ReleaseComObject(catalogObject);
            ReleaseComObject(managerObject);
        }
    }

    private static WindowsSearchItem? MapRow(OleDbDataReader reader, RootEntry root)
    {
        string? displayName = GetString(reader, 0);
        string? fileName = GetString(reader, 1);
        string? url = GetString(reader, 2);
        string? pathDisplay = GetString(reader, 3);
        string name = !string.IsNullOrWhiteSpace(displayName)
            ? displayName
            : (!string.IsNullOrWhiteSpace(fileName) ? fileName : string.Empty);
        string absolutePath = NormalizeSearchPath(pathDisplay, url);
        if (string.IsNullOrWhiteSpace(absolutePath) || !Path.IsPathRooted(absolutePath)) return null;

        string fullPath;
        try { fullPath = Path.GetFullPath(absolutePath); }
        catch (Exception ex) when (ex is ArgumentException or IOException or NotSupportedException) { return null; }
        if (!IsWithinRoot(root.Path, fullPath)) return null;

        if (!TryGetSafeKind(root.Path, fullPath, out string kind)) return null;
        string relativePath = Path.GetRelativePath(root.Path, fullPath);
        if (relativePath is "." or ".." || relativePath.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal))
            return null;
        relativePath = relativePath.Replace(Path.DirectorySeparatorChar, '/');
        if (Path.AltDirectorySeparatorChar != Path.DirectorySeparatorChar)
            relativePath = relativePath.Replace(Path.AltDirectorySeparatorChar, '/');

        if (string.IsNullOrWhiteSpace(name)) name = Path.GetFileName(fullPath);

        long? size = GetInt64(reader, 4);
        if (kind == "directory") size = null;
        long modified = GetUnixMilliseconds(reader, 5);
        return new WindowsSearchItem(name, relativePath, kind, size, modified, url);
    }

    private static bool TryGetSafeKind(string rootPath, string fullPath, out string kind)
    {
        kind = "file";
        string relativePath;
        try { relativePath = Path.GetRelativePath(rootPath, fullPath); }
        catch (Exception ex) when (ex is ArgumentException or IOException or NotSupportedException) { return false; }

        if (relativePath is "." or ".." || relativePath.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal))
            return false;

        string current = Path.GetFullPath(rootPath);
        string[] segments = relativePath.Split(
            new[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar },
            StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0) return false;

        for (int index = 0; index < segments.Length; index++)
        {
            current = Path.Combine(current, segments[index]);
            FileAttributes attributes;
            try { attributes = File.GetAttributes(current); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                // Ignore stale index rows and paths that are no longer accessible.
                return false;
            }

            // The directory browser blocks child reparse points. Apply the same
            // boundary to indexed results so a junction cannot broaden search scope.
            if ((attributes & FileAttributes.ReparsePoint) != 0) return false;

            bool isDirectory = (attributes & FileAttributes.Directory) != 0;
            if (index < segments.Length - 1 && !isDirectory) return false;
            if (index == segments.Length - 1) kind = isDirectory ? "directory" : "file";
        }

        return true;
    }

    private static string NormalizeSearchPath(string? pathDisplay, string? itemUrl)
    {
        if (!string.IsNullOrWhiteSpace(pathDisplay) && Path.IsPathRooted(pathDisplay))
            return pathDisplay;

        if (!string.IsNullOrWhiteSpace(itemUrl) && Uri.TryCreate(itemUrl, UriKind.Absolute, out Uri? uri) && uri.IsFile)
            return uri.LocalPath;

        return string.Empty;
    }

    private static string ToSearchScope(string rootPath)
    {
        string path = Path.GetFullPath(rootPath).Replace('\\', '/');
        // Windows Search's SCOPE predicate uses a file: URL-style path.
        return ("file:" + path).Replace("'", "''", StringComparison.Ordinal);
    }

    private static bool IsWithinRoot(string root, string candidate)
    {
        string normalizedRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        string normalizedCandidate = Path.TrimEndingDirectorySeparator(Path.GetFullPath(candidate));
        if (string.Equals(normalizedRoot, normalizedCandidate, StringComparison.OrdinalIgnoreCase)) return true;
        string prefix = Path.EndsInDirectorySeparator(normalizedRoot)
            ? normalizedRoot
            : normalizedRoot + Path.DirectorySeparatorChar;
        return normalizedCandidate.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
    }

    private static string? GetString(OleDbDataReader reader, int ordinal)
    {
        if (reader.IsDBNull(ordinal)) return null;
        object value = reader.GetValue(ordinal);
        return value as string ?? Convert.ToString(value, CultureInfo.InvariantCulture);
    }

    private static long? GetInt64(OleDbDataReader reader, int ordinal)
    {
        if (reader.IsDBNull(ordinal)) return null;
        try { return Convert.ToInt64(reader.GetValue(ordinal), CultureInfo.InvariantCulture); }
        catch (Exception ex) when (ex is FormatException or InvalidCastException or OverflowException) { return null; }
    }

    private static long GetUnixMilliseconds(OleDbDataReader reader, int ordinal)
    {
        if (reader.IsDBNull(ordinal)) return 0;
        try
        {
            object value = reader.GetValue(ordinal);
            if (value is DateTimeOffset dateTimeOffset) return dateTimeOffset.ToUnixTimeMilliseconds();
            DateTime dateTime = Convert.ToDateTime(value, CultureInfo.InvariantCulture);
            if (dateTime.Kind == DateTimeKind.Unspecified) dateTime = DateTime.SpecifyKind(dateTime, DateTimeKind.Local);
            return new DateTimeOffset(dateTime).ToUnixTimeMilliseconds();
        }
        catch (Exception ex) when (ex is FormatException or InvalidCastException or ArgumentOutOfRangeException) { return 0; }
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
        return parameters.ValueKind == JsonValueKind.Object &&
               parameters.TryGetProperty(name, out JsonElement value) &&
               value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;
    }

    private static int GetOptionalInt(JsonElement parameters, string name, int fallback, int minimum, int maximum)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out JsonElement value))
            return fallback;
        if (!value.TryGetInt32(out int parsed) || parsed < minimum || parsed > maximum)
            throw new NativeHostException("invalid_request", $"The '{name}' parameter is outside the allowed range.");
        return parsed;
    }

    private static void CheckHResult(int hresult)
    {
        if (hresult < 0) Marshal.ThrowExceptionForHR(hresult);
    }

    private static void ReleaseComObject(object? value)
    {
        if (value is not null && Marshal.IsComObject(value))
        {
            try { Marshal.FinalReleaseComObject(value); }
            catch (InvalidComObjectException) { }
        }
    }

    private static NativeHostException CreateSearchUnavailableException() =>
        new("windows_search_unavailable",
            "Windows Search could not be queried. Check that the Windows Search service is enabled and that the selected folder is included in the Windows index.");
}
