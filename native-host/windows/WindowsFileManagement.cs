using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.VisualBasic.FileIO;

namespace PocketFiles.NativeHost;

/// <summary>
/// Mutating filesystem operations for items beneath an explicitly registered root.
/// All destinations are resolved beneath that root and existing files are never overwritten.
/// Delete sends items to the Windows Recycle Bin rather than permanently deleting them.
/// </summary>
internal static class WindowsFileManagement
{
    private const int MaxSelectedItems = 500;
    private const int MaxUploadChunkBytes = 320 * 1024;
    private const long MaxUploadBytes = 256L * 1024 * 1024;
    private const int MaxClipboardPasteItems = 100;
    private const int MaxClipboardPasteEntries = 100_000;
    private const long MaxClipboardPasteBytes = 10L * 1024 * 1024 * 1024;
    private static readonly ConcurrentDictionary<string, UploadSession> Uploads = new(StringComparer.Ordinal);

    public static object BeginFileWrite(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string destinationRelativePath = GetOptionalString(parameters, "destinationRelativePath") ?? string.Empty;
        string destinationDirectory = ApprovedPathResolver.ResolveDirectory(root, destinationRelativePath);
        string name = ValidateLeafName(GetString(parameters, "name"));
        long expectedSize = GetOptionalLong(parameters, "size", 0, 0, MaxUploadBytes);
        string writeId = Guid.NewGuid().ToString("N");
        string temporaryPath = Path.Combine(destinationDirectory, $".pocketfiles-upload-{writeId}.tmp");
        string destinationPath = MakeUniqueUploadPath(destinationDirectory, name);

        try
        {
            using (new FileStream(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None)) { }
            var session = new UploadSession(root.Id, destinationDirectory, destinationPath, temporaryPath, expectedSize);
            if (!Uploads.TryAdd(writeId, session))
            {
                TryDeleteFile(temporaryPath);
                throw new NativeHostException("upload_unavailable", "PocketFiles could not start this file transfer.");
            }
        }
        catch (UnauthorizedAccessException)
        {
            throw new NativeHostException("access_denied", "Windows denied permission to add a file to this folder.");
        }
        catch (IOException)
        {
            throw new NativeHostException("upload_start_failed", "PocketFiles could not create a temporary file in the destination folder.");
        }

        return new { writeId, maximumChunkBytes = MaxUploadChunkBytes, maximumFileBytes = MaxUploadBytes };
    }

    public static object AppendFileWriteChunk(JsonElement parameters)
    {
        string writeId = GetString(parameters, "writeId");
        if (!Uploads.TryGetValue(writeId, out UploadSession? session))
            throw new NativeHostException("upload_not_found", "This file transfer has expired. Start the transfer again.");
        long offset = GetOptionalLong(parameters, "offset", 0, 0, MaxUploadBytes);
        string encoded = GetString(parameters, "data");
        byte[] bytes;
        try { bytes = Convert.FromBase64String(encoded); }
        catch (FormatException) { throw new NativeHostException("invalid_chunk", "The file transfer contained invalid encoded data."); }
        if (bytes.Length > MaxUploadChunkBytes)
            throw new NativeHostException("chunk_too_large", "The file transfer chunk exceeds the allowed size.");

        lock (session.Sync)
        {
            if (offset != session.ReceivedBytes)
                throw new NativeHostException("invalid_offset", "The file transfer sent chunks out of order. Start the transfer again.");
            if (bytes.LongLength > session.ExpectedSize - session.ReceivedBytes)
                throw new NativeHostException("upload_size_exceeded", "The file data exceeds the declared file size.");
            try
            {
                using var output = new FileStream(session.TemporaryPath, FileMode.Open, FileAccess.Write, FileShare.None);
                output.Position = offset;
                output.Write(bytes, 0, bytes.Length);
                session.ReceivedBytes += bytes.LongLength;
            }
            catch (UnauthorizedAccessException)
            {
                throw new NativeHostException("access_denied", "Windows denied permission to write this file.");
            }
            catch (IOException)
            {
                throw new NativeHostException("upload_write_failed", "Windows could not write the file data.");
            }
            return new { writeId, receivedBytes = session.ReceivedBytes, totalBytes = session.ExpectedSize };
        }
    }

    public static object FinishFileWrite(JsonElement parameters)
    {
        string writeId = GetString(parameters, "writeId");
        if (!Uploads.TryGetValue(writeId, out UploadSession? session))
            throw new NativeHostException("upload_not_found", "This file transfer has expired. Start the transfer again.");

        lock (session.Sync)
        {
            if (session.ReceivedBytes != session.ExpectedSize)
                throw new NativeHostException("incomplete_upload", "The file transfer is incomplete. Continue sending the remaining data.");
            try
            {
                if (File.Exists(session.DestinationPath) || Directory.Exists(session.DestinationPath))
                    throw new NativeHostException("destination_exists", "An item with that name now exists in the destination folder. Start the transfer again.");
                File.Move(session.TemporaryPath, session.DestinationPath);
                Uploads.TryRemove(writeId, out _);
            }
            catch (NativeHostException) { throw; }
            catch (UnauthorizedAccessException)
            {
                throw new NativeHostException("access_denied", "Windows denied permission to finish adding this file.");
            }
            catch (IOException)
            {
                throw new NativeHostException("upload_finish_failed", "Windows could not finish adding this file.");
            }
        }

        string relative = Path.GetRelativePath(RootManager.Get(session.RootId).Path, session.DestinationPath).Replace('\\', '/');
        return new { written = true, path = relative, name = Path.GetFileName(session.DestinationPath), size = session.ExpectedSize };
    }

    public static object CancelFileWrite(JsonElement parameters)
    {
        string writeId = GetString(parameters, "writeId");
        if (!Uploads.TryRemove(writeId, out UploadSession? session)) return new { cancelled = false };
        lock (session.Sync) TryDeleteFile(session.TemporaryPath);
        return new { cancelled = true };
    }

    /// <summary>
    /// Copies file-system items from the user's Windows CF_HDROP clipboard into
    /// the selected approved folder. Source paths come only from the OS clipboard;
    /// the extension cannot supply arbitrary external source paths.
    /// </summary>
    public static object PasteFromClipboard(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string destinationRelativePath = GetOptionalString(parameters, "destinationRelativePath") ?? string.Empty;
        string destinationDirectory = ApprovedPathResolver.ResolveDirectory(root, destinationRelativePath);
        NativeClipboard.ClipboardFileList clipboard = NativeClipboard.ReadFileDropList(MaxClipboardPasteItems);
        if (clipboard.Paths.Count == 0)
            throw new NativeHostException("clipboard_no_files", "The Windows clipboard does not contain copied files or folders. Copy items in File Explorer first, then paste in PocketFiles.");
        if ((clipboard.PreferredDropEffect & 2) != 0 && (clipboard.PreferredDropEffect & 1) == 0)
            throw new NativeHostException("clipboard_cut_not_supported", "The clipboard contains a Cut operation. PocketFiles currently supports Copy and Paste; use Ctrl+C in File Explorer instead of Ctrl+X.");

        string[] sources = clipboard.Paths
            .Select(NormalizeClipboardSourcePath)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        EnsureNoNestedClipboardSources(sources);

        var createdTargets = new List<string>();
        var copiedItems = new List<object>();
        int entriesCopied = 0;
        long bytesCopied = 0;
        try
        {
            foreach (string source in sources)
            {
                FileAttributes attributes = File.GetAttributes(source);
                if ((attributes & FileAttributes.ReparsePoint) != 0)
                    throw new NativeHostException("clipboard_source_link_blocked", "PocketFiles will not paste symbolic links, junctions, or other reparse-point items.");

                bool isDirectory = (attributes & FileAttributes.Directory) != 0;
                string name = Path.GetFileName(Path.TrimEndingDirectorySeparator(source));
                ValidateLeafName(name);
                if (isDirectory && ApprovedPathResolver.IsWithinRoot(source, destinationDirectory))
                    throw new NativeHostException("clipboard_paste_into_self", "A folder cannot be pasted into itself or one of its own subfolders.");

                string target = MakeUniqueUploadPath(destinationDirectory, name);
                createdTargets.Add(target);
                if (isDirectory)
                {
                    CopyClipboardDirectory(source, target, ref entriesCopied, ref bytesCopied);
                }
                else
                {
                    AddClipboardEntryBytes(new FileInfo(source).Length, ref entriesCopied, ref bytesCopied);
                    File.Copy(source, target, overwrite: false);
                }

                copiedItems.Add(new
                {
                    name = Path.GetFileName(target),
                    path = Path.GetRelativePath(root.Path, target).Replace('\\', '/'),
                    kind = isDirectory ? "directory" : "file"
                });
            }
        }
        catch (NativeHostException)
        {
            RollbackClipboardPaste(createdTargets);
            throw;
        }
        catch (UnauthorizedAccessException)
        {
            RollbackClipboardPaste(createdTargets);
            throw new NativeHostException("clipboard_paste_access_denied", "Windows denied access while pasting clipboard items into this folder.");
        }
        catch (IOException)
        {
            RollbackClipboardPaste(createdTargets);
            throw new NativeHostException("clipboard_paste_failed", "Windows could not complete the clipboard paste. No partial items were kept.");
        }
        catch (Exception)
        {
            RollbackClipboardPaste(createdTargets);
            throw;
        }

        return new
        {
            pasted = true,
            itemCount = copiedItems.Count,
            entryCount = entriesCopied,
            totalBytes = bytesCopied,
            items = copiedItems
        };
    }

    private static string NormalizeClipboardSourcePath(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathRooted(path) ||
            path.StartsWith("\\\\?\\", StringComparison.Ordinal) ||
            path.StartsWith("\\\\.\\", StringComparison.Ordinal))
            throw new NativeHostException("clipboard_invalid_path", "The clipboard contains an unsupported file-system path.");

        string fullPath;
        try { fullPath = Path.GetFullPath(path); }
        catch (Exception ex) when (ex is ArgumentException or IOException or NotSupportedException)
        {
            throw new NativeHostException("clipboard_invalid_path", "The clipboard contains an invalid file-system path.");
        }

        if (!File.Exists(fullPath) && !Directory.Exists(fullPath))
            throw new NativeHostException("clipboard_source_unavailable", "A file or folder from the clipboard no longer exists or cannot be accessed.");
        return Path.TrimEndingDirectorySeparator(fullPath);
    }

    private static void CopyClipboardDirectory(string sourceRoot, string destinationRoot, ref int entriesCopied, ref long bytesCopied)
    {
        Directory.CreateDirectory(destinationRoot);
        var pending = new Stack<(string Source, string Destination)>();
        pending.Push((sourceRoot, destinationRoot));

        while (pending.Count > 0)
        {
            (string sourceDirectory, string destinationDirectory) = pending.Pop();
            foreach (string sourceEntry in Directory.EnumerateFileSystemEntries(sourceDirectory))
            {
                FileAttributes attributes = File.GetAttributes(sourceEntry);
                if ((attributes & FileAttributes.ReparsePoint) != 0)
                    throw new NativeHostException("clipboard_source_link_blocked", "A pasted folder contains a symbolic link, junction, or other reparse point. The paste was cancelled.");

                string name = Path.GetFileName(sourceEntry);
                ValidateLeafName(name);
                string destinationEntry = Path.Combine(destinationDirectory, name);
                if ((attributes & FileAttributes.Directory) != 0)
                {
                    AddClipboardEntryBytes(0, ref entriesCopied, ref bytesCopied);
                    Directory.CreateDirectory(destinationEntry);
                    pending.Push((sourceEntry, destinationEntry));
                }
                else
                {
                    AddClipboardEntryBytes(new FileInfo(sourceEntry).Length, ref entriesCopied, ref bytesCopied);
                    File.Copy(sourceEntry, destinationEntry, overwrite: false);
                }
            }
        }
    }

    private static void AddClipboardEntryBytes(long length, ref int entriesCopied, ref long bytesCopied)
    {
        entriesCopied++;
        if (entriesCopied > MaxClipboardPasteEntries)
            throw new NativeHostException("clipboard_entry_limit", $"The pasted selection contains more than {MaxClipboardPasteEntries:N0} filesystem entries.");
        if (length < 0 || length > MaxClipboardPasteBytes - bytesCopied)
            throw new NativeHostException("clipboard_size_limit", $"The pasted selection exceeds the {MaxClipboardPasteBytes / (1024 * 1024 * 1024)} GB safety limit.");
        bytesCopied += length;
    }

    private static void EnsureNoNestedClipboardSources(string[] paths)
    {
        for (int left = 0; left < paths.Length; left++)
        {
            for (int right = left + 1; right < paths.Length; right++)
            {
                if (ApprovedPathResolver.IsWithinRoot(paths[left], paths[right]) ||
                    ApprovedPathResolver.IsWithinRoot(paths[right], paths[left]))
                    throw new NativeHostException("clipboard_overlapping_selection", "The clipboard contains a folder and one of its children. Copy the parent folder or its children, not both.");
            }
        }
    }

    private static void RollbackClipboardPaste(IEnumerable<string> createdTargets)
    {
        foreach (string target in createdTargets.Reverse())
        {
            try
            {
                if (Directory.Exists(target)) Directory.Delete(target, recursive: true);
                else if (File.Exists(target)) File.Delete(target);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    public static object CreateFolder(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string parentRelativePath = GetOptionalString(parameters, "parentRelativePath") ?? string.Empty;
        string name = ValidateLeafName(GetString(parameters, "name"));
        string parent = ApprovedPathResolver.ResolveDirectory(root, parentRelativePath);
        string destination = Path.GetFullPath(Path.Combine(parent, name));
        EnsureWithinRoot(root, destination);
        EnsureDestinationAvailable(destination);

        try
        {
            Directory.CreateDirectory(destination);
        }
        catch (UnauthorizedAccessException)
        {
            throw new NativeHostException("access_denied", "Windows denied permission to create this folder.");
        }
        catch (IOException)
        {
            throw new NativeHostException("create_folder_failed", "Windows could not create this folder. Check the folder name and available space.");
        }

        string relative = Path.GetRelativePath(root.Path, destination).Replace('\\', '/');
        return new
        {
            created = true,
            name,
            path = relative,
            kind = "directory",
            modified = ToUnixMilliseconds(Directory.GetLastWriteTimeUtc(destination))
        };
    }

    public static object RenameItem(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string relativePath = GetString(parameters, "relativePath");
        string newName = ValidateLeafName(GetString(parameters, "newName"));
        string source = ApprovedPathResolver.ResolveAny(root, relativePath);
        string? parent = Path.GetDirectoryName(source);
        if (string.IsNullOrWhiteSpace(parent))
            throw new NativeHostException("invalid_relative_path", "The approved root itself cannot be renamed.");

        string destination = Path.GetFullPath(Path.Combine(parent, newName));
        EnsureWithinRoot(root, destination);
        if (string.Equals(source, destination, StringComparison.OrdinalIgnoreCase))
        {
            return new
            {
                renamed = false,
                unchanged = true,
                oldPath = NormalizeRelative(relativePath),
                path = NormalizeRelative(relativePath),
                name = Path.GetFileName(source)
            };
        }
        EnsureDestinationAvailable(destination);

        try
        {
            if ((File.GetAttributes(source) & FileAttributes.Directory) != 0)
                Directory.Move(source, destination);
            else
                File.Move(source, destination);
        }
        catch (UnauthorizedAccessException)
        {
            throw new NativeHostException("access_denied", "Windows denied permission to rename this item.");
        }
        catch (IOException)
        {
            throw new NativeHostException("rename_failed", "Windows could not rename this item. It may be in use or the destination may have changed.");
        }

        string newRelativePath = Path.GetRelativePath(root.Path, destination).Replace('\\', '/');
        return new
        {
            renamed = true,
            oldPath = NormalizeRelative(relativePath),
            path = newRelativePath,
            name = newName
        };
    }

    public static object MoveItems(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string[] relativePaths = GetStringArray(parameters, "paths", MaxSelectedItems);
        if (relativePaths.Length == 0)
            throw new NativeHostException("empty_selection", "Select at least one item to move.");

        string destinationRelativePath = GetOptionalString(parameters, "destinationRelativePath") ?? string.Empty;
        string destinationDirectory = ApprovedPathResolver.ResolveDirectory(root, destinationRelativePath);
        var sources = relativePaths
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(path =>
            {
                string full = ApprovedPathResolver.ResolveAny(root, path);
                return new MoveSource(NormalizeRelative(path), full, Path.GetFileName(full),
                    (File.GetAttributes(full) & FileAttributes.Directory) != 0);
            })
            .ToArray();

        EnsureNoNestedSelection(sources.Select(item => item.FullPath).ToArray());

        var plans = new List<MovePlan>();
        var targetNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        int unchanged = 0;
        foreach (MoveSource source in sources)
        {
            if (source.IsDirectory && ApprovedPathResolver.IsWithinRoot(source.FullPath, destinationDirectory))
                throw new NativeHostException("move_into_self", "A folder cannot be moved into itself or one of its child folders.");

            string destination = Path.GetFullPath(Path.Combine(destinationDirectory, source.Name));
            EnsureWithinRoot(root, destination);
            if (string.Equals(source.FullPath, destination, StringComparison.OrdinalIgnoreCase))
            {
                unchanged++;
                continue;
            }
            if (!targetNames.Add(destination))
                throw new NativeHostException("duplicate_move_target", "Two selected items have the same name and cannot be moved into the same folder together.");
            EnsureDestinationAvailable(destination);
            plans.Add(new MovePlan(source, destination));
        }

        var completed = new List<MovePlan>();
        try
        {
            foreach (MovePlan plan in plans)
            {
                if (plan.Source.IsDirectory) Directory.Move(plan.Source.FullPath, plan.DestinationPath);
                else File.Move(plan.Source.FullPath, plan.DestinationPath);
                completed.Add(plan);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            bool rollbackSucceeded = true;
            for (int index = completed.Count - 1; index >= 0; index--)
            {
                MovePlan item = completed[index];
                try
                {
                    if (item.Source.IsDirectory) Directory.Move(item.DestinationPath, item.Source.FullPath);
                    else File.Move(item.DestinationPath, item.Source.FullPath);
                }
                catch
                {
                    rollbackSucceeded = false;
                }
            }

            if (rollbackSucceeded)
                throw new NativeHostException("move_failed", "Windows could not complete the move. Any items already moved were returned to their original locations.");
            throw new NativeHostException("partial_move", "Windows could not complete or fully roll back the move. Refresh the folder and check the affected locations.");
        }

        return new
        {
            moved = true,
            movedCount = completed.Count,
            unchangedCount = unchanged,
            items = completed.Select(item => new
            {
                oldPath = item.Source.RelativePath,
                path = Path.GetRelativePath(root.Path, item.DestinationPath).Replace('\\', '/'),
                name = item.Source.Name
            }).ToArray()
        };
    }

    public static object DeleteItems(JsonElement parameters)
    {
        RootEntry root = RootManager.Get(GetString(parameters, "rootId"));
        string[] relativePaths = GetStringArray(parameters, "paths", MaxSelectedItems);
        if (relativePaths.Length == 0)
            throw new NativeHostException("empty_selection", "Select at least one item to delete.");

        var items = relativePaths
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(path =>
            {
                string full = ApprovedPathResolver.ResolveAny(root, path);
                bool directory = (File.GetAttributes(full) & FileAttributes.Directory) != 0;
                return new DeleteItem(NormalizeRelative(path), full, directory);
            })
            .ToArray();
        EnsureNoNestedSelection(items.Select(item => item.FullPath).ToArray());

        int deleted = 0;
        var failures = new List<object>();
        foreach (DeleteItem item in items)
        {
            try
            {
                if (item.IsDirectory)
                {
                    FileSystem.DeleteDirectory(item.FullPath, UIOption.OnlyErrorDialogs,
                        RecycleOption.SendToRecycleBin, UICancelOption.ThrowException);
                }
                else
                {
                    FileSystem.DeleteFile(item.FullPath, UIOption.OnlyErrorDialogs,
                        RecycleOption.SendToRecycleBin, UICancelOption.ThrowException);
                }
                deleted++;
            }
            catch (Exception)
            {
                failures.Add(new { path = item.RelativePath, message = "Windows could not move this item to the Recycle Bin." });
            }
        }

        return new
        {
            deleted = deleted > 0,
            deletedCount = deleted,
            failedCount = failures.Count,
            failures
        };
    }

    private static string ValidateLeafName(string value)
    {
        string name = value;
        if (string.IsNullOrWhiteSpace(name) || name != name.Trim() || name is "." or ".." ||
            name.EndsWith(' ') || name.EndsWith('.') || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            name.Contains('/') || name.Contains('\\') || name.Contains(':') || IsReservedDeviceName(name))
        {
            throw new NativeHostException("invalid_name", "Enter a valid Windows file or folder name. Names cannot contain reserved characters, end in a dot or space, or use reserved device names.");
        }
        if (name.Length > 240)
            throw new NativeHostException("invalid_name", "The name is too long. Use 240 characters or fewer.");
        return name;
    }

    private static bool IsReservedDeviceName(string name)
    {
        string stem = name.Split('.', 2)[0];
        if (new[] { "CON", "PRN", "AUX", "NUL" }.Contains(stem, StringComparer.OrdinalIgnoreCase)) return true;
        if (stem.Length == 4 &&
            (stem.StartsWith("COM", StringComparison.OrdinalIgnoreCase) || stem.StartsWith("LPT", StringComparison.OrdinalIgnoreCase)))
        {
            char suffix = stem[3];
            return (suffix >= '1' && suffix <= '9') || suffix is '\u00B9' or '\u00B2' or '\u00B3';
        }
        return false;
    }

    private static string MakeUniquePath(string directory, string name)
    {
        string candidate = Path.Combine(directory, name);
        if (IsAvailableDestination(candidate)) return candidate;
        string stem = Path.GetFileNameWithoutExtension(name);
        string extension = Path.GetExtension(name);
        for (int index = 2; index < 10_000; index++)
        {
            candidate = Path.Combine(directory, $"{stem} ({index}){extension}");
            if (IsAvailableDestination(candidate)) return candidate;
        }
        throw new NativeHostException("destination_name_exhausted", "PocketFiles could not generate an available filename.");
    }

    private static string MakeUniqueUploadPath(string directory, string name)
    {
        string candidate = Path.Combine(directory, name);
        if (IsAvailableDestination(candidate)) return candidate;
        string stem = Path.GetFileNameWithoutExtension(name);
        string extension = Path.GetExtension(name);
        for (int index = 2; index < 10_000; index++)
        {
            candidate = Path.Combine(directory, $"{stem} ({index}){extension}");
            if (IsAvailableDestination(candidate)) return candidate;
        }
        throw new NativeHostException("destination_name_exhausted", "PocketFiles could not generate an available filename.");
    }

    private static bool IsAvailableDestination(string path)
        => !File.Exists(path) && !Directory.Exists(path) &&
           !Uploads.Values.Any(session => string.Equals(session.DestinationPath, path, StringComparison.OrdinalIgnoreCase));

    private static long GetOptionalLong(JsonElement parameters, string name, long fallback, long minimum, long maximum)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out JsonElement value)) return fallback;
        if (!value.TryGetInt64(out long parsed) || parsed < minimum || parsed > maximum)
            throw new NativeHostException("invalid_request", $"The '{name}' parameter is outside the allowed range.");
        return parsed;
    }

    private static void EnsureDestinationAvailable(string path)
    {
        if (File.Exists(path) || Directory.Exists(path))
            throw new NativeHostException("destination_exists", "An item with that name already exists in the destination folder. Nothing was overwritten.");
    }

    private static void EnsureWithinRoot(RootEntry root, string destination)
    {
        if (!ApprovedPathResolver.IsWithinRoot(root.Path, destination))
            throw new NativeHostException("path_outside_root", "The requested destination is outside the approved folder.");
    }

    private static void EnsureNoNestedSelection(string[] paths)
    {
        for (int left = 0; left < paths.Length; left++)
        {
            for (int right = left + 1; right < paths.Length; right++)
            {
                if (ApprovedPathResolver.IsWithinRoot(paths[left], paths[right]) ||
                    ApprovedPathResolver.IsWithinRoot(paths[right], paths[left]))
                    throw new NativeHostException("overlapping_selection", "The selection contains a folder and one of its children. Select the parent folder or its children, not both.");
            }
        }
    }

    private static string NormalizeRelative(string path)
    {
        string normalized = path.Replace('\\', '/').Trim('/');
        string[] segments = normalized.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0 || segments.Any(segment => segment is "." or ".."))
            throw new NativeHostException("invalid_relative_path", "The selected item path is invalid.");
        return string.Join('/', segments);
    }

    private static string GetString(JsonElement parameters, string name)
    {
        string? value = GetOptionalString(parameters, name);
        if (string.IsNullOrWhiteSpace(value))
            throw new NativeHostException("invalid_request", $"The '{name}' parameter is required.");
        return value;
    }

    private static string? GetOptionalString(JsonElement parameters, string name)
        => parameters.ValueKind == JsonValueKind.Object && parameters.TryGetProperty(name, out JsonElement value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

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

    private static long ToUnixMilliseconds(DateTime utc)
        => new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc)).ToUnixTimeMilliseconds();

    // Upload staging cleanup must never hide the original upload error.
    // This helper is local to WindowsFileManagement; the similarly named
    // helper in WindowsFileOperations is private to that separate class.
    private static void TryDeleteFile(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private sealed record MoveSource(string RelativePath, string FullPath, string Name, bool IsDirectory);
    private sealed record MovePlan(MoveSource Source, string DestinationPath);
    private sealed record DeleteItem(string RelativePath, string FullPath, bool IsDirectory);

    private sealed class UploadSession
    {
        public string RootId { get; }
        public string DestinationDirectory { get; }
        public string DestinationPath { get; }
        public string TemporaryPath { get; }
        public long ExpectedSize { get; }
        public long ReceivedBytes { get; set; }
        public object Sync { get; } = new();

        public UploadSession(string rootId, string destinationDirectory, string destinationPath, string temporaryPath, long expectedSize)
        {
            RootId = rootId;
            DestinationDirectory = destinationDirectory;
            DestinationPath = destinationPath;
            TemporaryPath = temporaryPath;
            ExpectedSize = expectedSize;
        }
    }
}
