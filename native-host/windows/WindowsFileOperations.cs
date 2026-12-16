using System.Diagnostics;
using System.IO.Compression;
using System.Text.Json;
using System.Windows.Forms;

namespace PocketFiles.NativeHost;

internal static class WindowsFileOperations
{
    private const int MaxReadChunkBytes = 480 * 1024;
    private const int MaxSelectedItems = 500;
    private const int MaxZipEntries = 100_000;
    private const int MaxExtractEntries = 20_000;
    private const long MaxExtractBytes = 1024L * 1024 * 1024;
    private static readonly HashSet<string> RunnableExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".exe", ".com", ".scr", ".bat", ".cmd"
    };

    public static object GetMetadata(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string relativePath = GetString(parameters, "relativePath");
        string fullPath = ApprovedPathResolver.ResolveAny(root, relativePath);
        FileAttributes attributes = File.GetAttributes(fullPath);
        bool isDirectory = (attributes & FileAttributes.Directory) != 0;
        FileInfo? info = isDirectory ? null : new FileInfo(fullPath);
        DirectoryInfo? directoryInfo = isDirectory ? new DirectoryInfo(fullPath) : null;
        DateTime modified = isDirectory ? directoryInfo!.LastWriteTimeUtc : info!.LastWriteTimeUtc;
        DateTime created = isDirectory ? directoryInfo!.CreationTimeUtc : info!.CreationTimeUtc;
        DateTime accessed = isDirectory ? directoryInfo!.LastAccessTimeUtc : info!.LastAccessTimeUtc;
        string name = Path.GetFileName(Path.TrimEndingDirectorySeparator(fullPath));
        if (string.IsNullOrEmpty(name)) name = root.Name;
        return new
        {
            name,
            path = relativePath.Replace('\\', '/').Trim('/'),
            kind = isDirectory ? "directory" : "file",
            size = isDirectory ? (long?)null : info!.Length,
            modified = ToUnixMilliseconds(modified),
            created = ToUnixMilliseconds(created),
            accessed = ToUnixMilliseconds(accessed),
            extension = isDirectory ? string.Empty : Path.GetExtension(fullPath).ToLowerInvariant(),
            isHidden = (attributes & FileAttributes.Hidden) != 0,
            isReadOnly = (attributes & FileAttributes.ReadOnly) != 0,
            isReparsePoint = (attributes & FileAttributes.ReparsePoint) != 0,
            contentType = GuessContentType(fullPath)
        };
    }

    public static object OpenFile(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string relativePath = GetString(parameters, "relativePath");
        string fullPath = ApprovedPathResolver.ResolveAny(root, relativePath);
        Process.Start(new ProcessStartInfo { FileName = fullPath, UseShellExecute = true });
        return new { opened = true, path = relativePath.Replace('\\', '/').Trim('/') };
    }

    /// <summary>
    /// Launches a user-selected executable or command script through the Windows
    /// shell's normal Open verb. This is deliberately not a command runner:
    /// callers cannot provide arguments, a working directory, or an elevation verb.
    /// </summary>
    public static object RunExecutable(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string relativePath = GetString(parameters, "relativePath");
        string fullPath = ApprovedPathResolver.ResolveFile(root, relativePath);
        string extension = Path.GetExtension(fullPath);

        if (!RunnableExtensions.Contains(extension))
        {
            throw new NativeHostException(
                "unsupported_executable_type",
                "PocketFiles can run .exe, .com, .scr, .bat, and .cmd files. This file type is not enabled for direct execution.");
        }

        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = fullPath,
                WorkingDirectory = Path.GetDirectoryName(fullPath) ?? root.Path,
                UseShellExecute = true,
                Verb = "open",
                WindowStyle = ProcessWindowStyle.Normal
            });
        }
        catch (System.ComponentModel.Win32Exception exception)
        {
            throw new NativeHostException("launch_failed", $"Windows could not launch this file: {exception.Message}");
        }
        catch (InvalidOperationException exception)
        {
            throw new NativeHostException("launch_failed", $"Windows could not start this file: {exception.Message}");
        }

        return new
        {
            started = true,
            path = relativePath.Replace('\\', '/').Trim('/'),
            extension = extension.ToLowerInvariant(),
            launchMethod = "windows-shell-open",
            requestedElevation = false
        };
    }

    public static object RevealInExplorer(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string relativePath = GetString(parameters, "relativePath");
        string fullPath = ApprovedPathResolver.ResolveAny(root, relativePath);
        if ((File.GetAttributes(fullPath) & FileAttributes.Directory) != 0)
        {
            var start = new ProcessStartInfo { FileName = "explorer.exe", UseShellExecute = false };
            start.ArgumentList.Add(fullPath);
            Process.Start(start);
        }
        else
        {
            var start = new ProcessStartInfo { FileName = "explorer.exe", UseShellExecute = false };
            start.ArgumentList.Add($"/select,{fullPath}");
            Process.Start(start);
        }
        return new { revealed = true, path = relativePath.Replace('\\', '/').Trim('/') };
    }

    public static object CopyToClipboard(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string[] relativePaths = GetStringArray(parameters, "paths", MaxSelectedItems);
        if (relativePaths.Length == 0)
            throw new NativeHostException("empty_selection", "Select at least one file or folder to copy.");

        string[] fullPaths = relativePaths
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(relativePath => ApprovedPathResolver.ResolveAny(root, relativePath))
            .ToArray();

        for (int left = 0; left < fullPaths.Length; left++)
        {
            for (int right = left + 1; right < fullPaths.Length; right++)
            {
                if (ApprovedPathResolver.IsWithinRoot(fullPaths[left], fullPaths[right]) ||
                    ApprovedPathResolver.IsWithinRoot(fullPaths[right], fullPaths[left]))
                    throw new NativeHostException("overlapping_clipboard_selection", "The selection contains a folder and one of its children. Copy the parent folder or its children, not both.");
            }
        }

        // Publish persistent CF_HDROP data plus Shell's preferred copy effect.
        // This is readable by File Explorer and Chromium's Windows clipboard path.
        return NativeClipboard.SetFileDropList(fullPaths);
    }

    public static object ReadFileChunk(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string relativePath = GetString(parameters, "relativePath");
        string fullPath = ApprovedPathResolver.ResolveFile(root, relativePath);
        long offset = GetOptionalLong(parameters, "offset", 0, 0, long.MaxValue);
        int length = GetOptionalInt(parameters, "length", MaxReadChunkBytes, 1, MaxReadChunkBytes);
        long? expectedSize = TryGetOptionalLong(parameters, "expectedSize");
        long? expectedModified = TryGetOptionalSignedLong(parameters, "expectedModified");

        using var stream = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        long initialLength = stream.Length;
        long initialModified = ToUnixMilliseconds(File.GetLastWriteTimeUtc(fullPath));
        if (expectedSize.HasValue && expectedSize.Value != initialLength ||
            expectedModified.HasValue && expectedModified.Value != initialModified)
            throw new NativeHostException("file_changed", "The file changed while PocketFiles was reading it. Start the read again.");
        if (offset > stream.Length)
            throw new NativeHostException("invalid_offset", "The requested read offset is beyond the end of the file.");
        stream.Position = offset;
        int requested = (int)Math.Min(length, stream.Length - offset);
        byte[] buffer = new byte[requested];
        int read = 0;
        while (read < requested)
        {
            int count = stream.Read(buffer, read, requested - read);
            if (count == 0) break;
            read += count;
        }
        if (read != buffer.Length) Array.Resize(ref buffer, read);
        long finalModified = ToUnixMilliseconds(File.GetLastWriteTimeUtc(fullPath));
        if (stream.Length != initialLength || finalModified != initialModified)
            throw new NativeHostException("file_changed", "The file changed while PocketFiles was reading it. Start the read again.");
        return new
        {
            offset,
            nextOffset = offset + read,
            totalLength = initialLength,
            modified = initialModified,
            data = Convert.ToBase64String(buffer),
            eof = offset + read >= initialLength
        };
    }

    public static object CreateZip(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string[] relativePaths = GetStringArray(parameters, "paths", MaxSelectedItems);
        if (relativePaths.Length == 0)
            throw new NativeHostException("empty_selection", "Select at least one file or folder to create an archive.");

        string destinationRelativePath = GetOptionalString(parameters, "destinationRelativePath") ?? string.Empty;
        string destinationDirectory = ApprovedPathResolver.ResolveDirectory(root, destinationRelativePath);
        var sources = relativePaths.Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(path => (Relative: NormalizeRelative(path), Full: ApprovedPathResolver.ResolveAny(root, path)))
            .ToArray();

        string suggestedName = GetOptionalString(parameters, "archiveName") ??
            (sources.Length == 1 ? Path.GetFileName(sources[0].Full.TrimEnd(Path.DirectorySeparatorChar)) + ".zip" : "PocketFiles-selection.zip");
        string archiveName = SanitizeArchiveName(suggestedName);
        string archivePath = MakeUniquePath(destinationDirectory, archiveName);
        int entryCount = 0;
        int skipped = 0;
        var writtenEntries = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            using (var output = new FileStream(archivePath, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None))
            using (var archive = new ZipArchive(output, ZipArchiveMode.Create, leaveOpen: false))
            {
                foreach (var source in sources)
                {
                    string entryPrefix = source.Relative;
                    AddPathToArchive(archive, source.Full, entryPrefix, archivePath, writtenEntries, ref entryCount, ref skipped);
                }
            }
        }
        catch
        {
            TryDeleteFile(archivePath);
            throw;
        }

        string relativeResult = Path.GetRelativePath(root.Path, archivePath).Replace('\\', '/');
        return new
        {
            created = true,
            path = relativeResult,
            name = Path.GetFileName(archivePath),
            size = new FileInfo(archivePath).Length,
            entryCount,
            skippedReparsePoints = skipped,
            modified = ToUnixMilliseconds(File.GetLastWriteTimeUtc(archivePath))
        };
    }

    public static object ExtractZip(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string archiveRelativePath = GetString(parameters, "archiveRelativePath");
        string archivePath = ApprovedPathResolver.ResolveFile(root, archiveRelativePath);
        string destinationRelativePath = GetOptionalString(parameters, "destinationRelativePath") ?? string.Empty;
        string destinationParent = ApprovedPathResolver.ResolveDirectory(root, destinationRelativePath);

        string baseName = Path.GetFileNameWithoutExtension(archivePath);
        if (string.IsNullOrWhiteSpace(baseName)) baseName = "Extracted";
        string targetDirectory = MakeUniqueDirectory(destinationParent, SanitizeFolderName(baseName));
        Directory.CreateDirectory(targetDirectory);
        int extractedFiles = 0;
        int createdDirectories = 0;
        long totalBytes = 0;

        try
        {
            using ZipArchive archive = ZipFile.OpenRead(archivePath);
            if (archive.Entries.Count > MaxExtractEntries)
                throw new NativeHostException("archive_entry_limit", $"This archive contains more than {MaxExtractEntries:N0} entries.");

            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                string normalizedEntry = ValidateArchiveEntryName(entry.FullName);
                if (normalizedEntry.Length == 0) continue;
                // Unix ZIP metadata can mark an entry as a symbolic link, while the
                // DOS attribute field can mark Windows reparse points. Never recreate either.
                int unixType = (entry.ExternalAttributes >> 16) & 0xF000;
                int dosAttributes = entry.ExternalAttributes & 0xFFFF;
                if (unixType == 0xA000 ||
                    (dosAttributes & (int)FileAttributes.ReparsePoint) != 0)
                    throw new NativeHostException("archive_symlink_blocked", "This archive contains a link or reparse-point entry, which PocketFiles will not extract.");

                string targetPath = Path.GetFullPath(Path.Combine(targetDirectory, normalizedEntry.Replace('/', Path.DirectorySeparatorChar)));
                if (!ApprovedPathResolver.IsWithinRoot(targetDirectory, targetPath))
                    throw new NativeHostException("unsafe_archive_path", "The archive contains a path that escapes the extraction folder.");

                bool isDirectory = entry.FullName.EndsWith('/') || entry.FullName.EndsWith('\\');
                if (isDirectory)
                {
                    Directory.CreateDirectory(targetPath);
                    createdDirectories++;
                    continue;
                }

                if (entry.Length > MaxExtractBytes - totalBytes)
                    throw new NativeHostException("archive_size_limit", $"The extracted data would exceed {MaxExtractBytes / (1024L * 1024):N0} MB.");

                string? parent = Path.GetDirectoryName(targetPath);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                using Stream source = entry.Open();
                using var output = new FileStream(targetPath, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                long copied = CopyEntryBounded(source, output, entry.Length, MaxExtractBytes - totalBytes);
                totalBytes = checked(totalBytes + copied);
                extractedFiles++;
            }
        }
        catch (InvalidDataException)
        {
            TryDeleteDirectory(targetDirectory);
            throw new NativeHostException("invalid_archive", "The selected file is not a supported ZIP archive or is corrupted.");
        }
        catch
        {
            TryDeleteDirectory(targetDirectory);
            throw;
        }

        string targetRelativePath = Path.GetRelativePath(root.Path, targetDirectory).Replace('\\', '/');
        return new
        {
            extracted = true,
            targetRelativePath,
            targetName = Path.GetFileName(targetDirectory),
            extractedFiles,
            createdDirectories,
            totalBytes
        };
    }

    private static long CopyEntryBounded(Stream source, Stream destination, long declaredLength, long remainingBudget)
    {
        byte[] buffer = new byte[64 * 1024];
        long copied = 0;
        while (true)
        {
            int read = source.Read(buffer, 0, buffer.Length);
            if (read == 0) break;
            copied = checked(copied + read);
            if (copied > declaredLength)
                throw new InvalidDataException("The ZIP entry expanded beyond its declared size.");
            if (copied > remainingBudget)
                throw new NativeHostException("archive_size_limit", $"The extracted data would exceed {MaxExtractBytes / (1024L * 1024):N0} MB.");
            destination.Write(buffer, 0, read);
        }
        if (copied != declaredLength)
            throw new InvalidDataException("The ZIP entry size does not match its directory record.");
        return copied;
    }

    private static void AddPathToArchive(ZipArchive archive, string sourcePath, string entryPath, string archivePath, HashSet<string> writtenEntries, ref int entryCount, ref int skipped)
    {
        var pending = new Stack<(string SourcePath, string EntryPath)>();
        pending.Push((sourcePath, entryPath));
        while (pending.Count > 0)
        {
            var current = pending.Pop();
            if (string.Equals(Path.GetFullPath(current.SourcePath), archivePath, StringComparison.OrdinalIgnoreCase)) continue;

            FileAttributes attributes = File.GetAttributes(current.SourcePath);
            if ((attributes & FileAttributes.ReparsePoint) != 0)
            {
                skipped++;
                continue;
            }

            bool isDirectory = (attributes & FileAttributes.Directory) != 0;
            string safeEntryPath = current.EntryPath.Replace('\\', '/').Trim('/');
            if (isDirectory)
            {
                string directoryEntry = safeEntryPath + "/";
                if (writtenEntries.Add(directoryEntry))
                {
                    archive.CreateEntry(directoryEntry);
                    entryCount++;
                    if (entryCount > MaxZipEntries)
                        throw new NativeHostException("archive_entry_limit", $"The selected items exceed {MaxZipEntries:N0} ZIP entries.");
                }

                // Bound the temporary child list as well as the final archive entry
                // count; a single folder can contain an unusually large number of items.
                var children = new List<string>();
                foreach (string child in Directory.EnumerateFileSystemEntries(current.SourcePath))
                {
                    if ((long)entryCount + pending.Count + children.Count + 1 > MaxZipEntries)
                        throw new NativeHostException("archive_entry_limit", $"The selected items exceed {MaxZipEntries:N0} ZIP entries.");
                    children.Add(child);
                }
                children.Sort((left, right) => StringComparer.OrdinalIgnoreCase.Compare(
                    Path.GetFileName(left), Path.GetFileName(right)));

                // Reverse before pushing so the archive order remains predictable.
                for (int index = children.Count - 1; index >= 0; index--)
                {
                    string child = children[index];
                    string name = Path.GetFileName(child);
                    pending.Push((child, safeEntryPath + "/" + name));
                }
                continue;
            }

            var info = new FileInfo(current.SourcePath);
            if (!info.Exists || !writtenEntries.Add(safeEntryPath)) continue;
            ZipArchiveEntry entry = archive.CreateEntry(safeEntryPath, CompressionLevel.Optimal);
            entry.LastWriteTime = ClampZipTimestamp(info.LastWriteTime);
            using Stream source = new FileStream(current.SourcePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using Stream target = entry.Open();
            source.CopyTo(target);
            entryCount++;
            if (entryCount > MaxZipEntries)
                throw new NativeHostException("archive_entry_limit", $"The selected items exceed {MaxZipEntries:N0} ZIP entries.");
        }
    }

    private static string ValidateArchiveEntryName(string name)
    {
        string normalized = name.Replace('\\', '/');
        if (normalized.StartsWith('/') || Path.IsPathRooted(name) || normalized.Contains(':') || normalized.Contains('\0'))
            throw new NativeHostException("unsafe_archive_path", "The archive contains an absolute or unsafe path.");
        string[] segments = normalized.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Any(segment => segment is "." or ".." || segment.EndsWith(' ') || segment.EndsWith('.') ||
            segment.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || IsReservedWindowsDeviceName(segment)))
            throw new NativeHostException("unsafe_archive_path", "The archive contains an invalid, reserved, or escaping path.");
        return string.Join('/', segments);
    }

    private static bool IsReservedWindowsDeviceName(string segment)
    {
        int extensionSeparator = segment.IndexOf('.');
        string stem = extensionSeparator >= 0 ? segment[..extensionSeparator] : segment;
        if (stem.Equals("CON", StringComparison.OrdinalIgnoreCase) ||
            stem.Equals("PRN", StringComparison.OrdinalIgnoreCase) ||
            stem.Equals("AUX", StringComparison.OrdinalIgnoreCase) ||
            stem.Equals("NUL", StringComparison.OrdinalIgnoreCase))
            return true;

        if (stem.Length == 4 &&
            (stem.StartsWith("COM", StringComparison.OrdinalIgnoreCase) ||
             stem.StartsWith("LPT", StringComparison.OrdinalIgnoreCase)))
        {
            char suffix = stem[3];
            return (suffix >= '1' && suffix <= '9') || suffix == '\u00B9' || suffix == '\u00B2' || suffix == '\u00B3';
        }

        return false;
    }

    private static string SanitizeArchiveName(string name)
    {
        string value = Path.GetFileName(name.Trim());
        if (string.IsNullOrWhiteSpace(value)) value = "PocketFiles-archive.zip";
        foreach (char invalid in Path.GetInvalidFileNameChars()) value = value.Replace(invalid, '_');
        if (!value.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) value += ".zip";
        return value;
    }

    private static string SanitizeFolderName(string name)
    {
        string value = Path.GetFileName(name.Trim());
        foreach (char invalid in Path.GetInvalidFileNameChars()) value = value.Replace(invalid, '_');
        return string.IsNullOrWhiteSpace(value) ? "Extracted" : value;
    }

    private static string MakeUniquePath(string directory, string name)
    {
        string candidate = Path.Combine(directory, name);
        if (!File.Exists(candidate) && !Directory.Exists(candidate)) return candidate;
        string stem = Path.GetFileNameWithoutExtension(name);
        string extension = Path.GetExtension(name);
        for (int index = 2; index < 10_000; index++)
        {
            candidate = Path.Combine(directory, $"{stem} ({index}){extension}");
            if (!File.Exists(candidate) && !Directory.Exists(candidate)) return candidate;
        }
        throw new NativeHostException("destination_name_exhausted", "PocketFiles could not generate a unique archive name.");
    }

    private static string MakeUniqueDirectory(string parent, string name)
    {
        string candidate = Path.Combine(parent, name);
        if (!Directory.Exists(candidate) && !File.Exists(candidate)) return candidate;
        for (int index = 2; index < 10_000; index++)
        {
            candidate = Path.Combine(parent, $"{name} ({index})");
            if (!Directory.Exists(candidate) && !File.Exists(candidate)) return candidate;
        }
        throw new NativeHostException("destination_name_exhausted", "PocketFiles could not generate a unique extraction folder.");
    }

    private static DateTimeOffset ClampZipTimestamp(DateTime value)
    {
        DateTime local = DateTime.SpecifyKind(value, DateTimeKind.Local);
        if (local.Year < 1980) local = new DateTime(1980, 1, 1, 0, 0, 0, DateTimeKind.Local);
        if (local.Year > 2107) local = new DateTime(2107, 12, 31, 23, 59, 58, DateTimeKind.Local);
        return new DateTimeOffset(local);
    }

    private static long ToUnixMilliseconds(DateTime utc)
        => new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc)).ToUnixTimeMilliseconds();

    private static string GuessContentType(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".txt" or ".log" or ".md" or ".csv" or ".json" or ".xml" or ".yaml" or ".yml" or ".js" or ".ts" or ".css" or ".html" or ".htm" => "text/plain",
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".bmp" => "image/bmp",
        ".svg" => "image/svg+xml",
        ".pdf" => "application/pdf",
        ".zip" => "application/zip",
        _ => "application/octet-stream"
    };

    private static string[] GetStringArray(JsonElement parameters, string name, int maximum)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out JsonElement value) || value.ValueKind != JsonValueKind.Array)
            throw new NativeHostException("invalid_request", $"The '{name}' array is required.");
        if (value.GetArrayLength() > maximum)
            throw new NativeHostException("selection_limit", $"Select no more than {maximum:N0} items at once.");
        var result = new List<string>();
        foreach (JsonElement item in value.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(item.GetString()))
                throw new NativeHostException("invalid_request", $"Every item in '{name}' must be a relative path.");
            result.Add(item.GetString()!);
        }
        return result.ToArray();
    }

    private static string GetString(JsonElement parameters, string name)
    {
        string? value = GetOptionalString(parameters, name);
        if (string.IsNullOrWhiteSpace(value)) throw new NativeHostException("invalid_request", $"The '{name}' parameter is required.");
        return value;
    }

    private static string? GetOptionalString(JsonElement parameters, string name)
        => parameters.ValueKind == JsonValueKind.Object && parameters.TryGetProperty(name, out JsonElement value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static int GetOptionalInt(JsonElement parameters, string name, int fallback, int minimum, int maximum)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out JsonElement value)) return fallback;
        if (!value.TryGetInt32(out int parsed) || parsed < minimum || parsed > maximum)
            throw new NativeHostException("invalid_request", $"The '{name}' parameter is outside the allowed range.");
        return parsed;
    }

    private static long? TryGetOptionalLong(JsonElement parameters, string name)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out JsonElement value)) return null;
        if (!value.TryGetInt64(out long parsed) || parsed < 0)
            throw new NativeHostException("invalid_request", $"The '{name}' parameter must be a non-negative integer.");
        return parsed;
    }

    private static long? TryGetOptionalSignedLong(JsonElement parameters, string name)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out JsonElement value)) return null;
        if (!value.TryGetInt64(out long parsed))
            throw new NativeHostException("invalid_request", $"The '{name}' parameter must be an integer.");
        return parsed;
    }

    private static long GetOptionalLong(JsonElement parameters, string name, long fallback, long minimum, long maximum)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out JsonElement value)) return fallback;
        if (!value.TryGetInt64(out long parsed) || parsed < minimum || parsed > maximum)
            throw new NativeHostException("invalid_request", $"The '{name}' parameter is outside the allowed range.");
        return parsed;
    }

    private static string NormalizeRelative(string path)
    {
        string normalized = path.Replace('\\', '/').Trim('/');
        string[] segments = normalized.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0 || segments.Any(segment => segment is "." or ".."))
            throw new NativeHostException("invalid_relative_path", "The selected item path is invalid.");
        return string.Join('/', segments);
    }

    private static void TryDeleteFile(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }

    private static void TryDeleteDirectory(string path)
    {
        try
        {
            if (!Directory.Exists(path)) return;
            foreach (string entry in Directory.EnumerateFileSystemEntries(path))
            {
                try
                {
                    FileAttributes attributes = File.GetAttributes(entry);
                    if ((attributes & FileAttributes.ReparsePoint) != 0) continue;
                    if ((attributes & FileAttributes.Directory) != 0) TryDeleteDirectory(entry);
                    else File.Delete(entry);
                }
                catch { }
            }
            Directory.Delete(path, recursive: false);
        }
        catch { }
    }
}
