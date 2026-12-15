using System.Windows.Forms;

namespace PocketFiles.NativeHost;

internal static class NativeOperations
{
    private const int ProtocolVersion = 1;
    private const int DefaultPageSize = 100;
    private const int MaxPageSize = 250;
    private const int MaxDirectoryEntries = 100_000;

    public static object Execute(string method, System.Text.Json.JsonElement parameters)
    {
        return method switch
        {
            "handshake" => Handshake(),
            "getCapabilities" => Capabilities(),
            "selectRoot" => SelectRoot(),
            "listRoots" => new { roots = RootManager.List() },
            "registerRoot" => RegisterRoot(GetString(parameters, "path")),
            "removeRoot" => RemoveRoot(GetString(parameters, "rootId")),
            "listDirectory" => ListDirectory(parameters),
            "getMetadata" => WindowsFileOperations.GetMetadata(parameters),
            "openFile" => WindowsFileOperations.OpenFile(parameters),
            "revealInExplorer" => WindowsFileOperations.RevealInExplorer(parameters),
            "copyToClipboard" => WindowsFileOperations.CopyToClipboard(parameters),
            "readFileChunk" => WindowsFileOperations.ReadFileChunk(parameters),
            "createZip" => WindowsFileOperations.CreateZip(parameters),
            "extractZip" => WindowsFileOperations.ExtractZip(parameters),
            "cancelSearch" => CancelSearch(parameters),
            _ => throw new NativeHostException("unknown_method", $"The method '{method}' is not supported by this native host.")
        };
    }

    private static object Handshake() => new
    {
        protocol = "pocketfiles.native",
        protocolVersion = ProtocolVersion,
        hostVersion = "0.7.3",
        platform = "windows",
        capabilities = Capabilities()
    };

    private static object Capabilities() => new
    {
        nativeFolderPicker = true,
        persistentRoots = true,
        listRoots = true,
        listDirectory = true,
        directoryPaging = true,
        maxPageSize = MaxPageSize,
        filePreview = true,
        fileMetadata = true,
        openFile = true,
        revealInExplorer = true,
        nativeClipboardCopy = true,
        chunkedFileRead = true,
        zipCreation = true,
        zipExtraction = true,
        maximumReadChunkBytes = 491520,
        maximumClipboardItems = 500,
        maximumZipEntries = 100000,
        maximumExtractEntries = 20000,
        maximumExtractBytes = 1073741824,
        windowsSearch = true,
        filenameSearch = true,
        indexedContentSearch = true,
        searchCancellation = true,
        searchPaging = true,
        maxSearchPageSize = 100,
        maxSearchResults = 5000,
        liveFilenameFallback = true,
        maxLiveFilenameScanEntries = 500000,
        liveFilenameFallbackTimeoutSeconds = 30
    };

    private static object CancelSearch(System.Text.Json.JsonElement parameters)
    {
        string searchId = GetString(parameters, "searchId");
        return new { cancelled = SearchRequestManager.Cancel(searchId) };
    }

    private static object SelectRoot()
    {
        // Native messaging hosts are launched without a visible main window.
        // Supplying an explicit top-most owner keeps the picker in front of the
        // browser instead of allowing it to open behind the side panel.
        using var owner = new Form
        {
            FormBorderStyle = FormBorderStyle.None,
            ShowInTaskbar = false,
            StartPosition = FormStartPosition.CenterScreen,
            Size = new System.Drawing.Size(1, 1),
            Opacity = 0,
            TopMost = true
        };
        owner.Show();
        owner.Activate();

        using var picker = new FolderBrowserDialog
        {
            Description = "Choose a folder for PocketFiles to browse.",
            UseDescriptionForTitle = true,
            ShowNewFolderButton = false
        };

        DialogResult result;
        try
        {
            result = picker.ShowDialog(owner);
        }
        finally
        {
            owner.Close();
        }

        if (result != DialogResult.OK || string.IsNullOrWhiteSpace(picker.SelectedPath))
            return new { cancelled = true, root = (RootEntry?)null };

        RootEntry root = RootManager.Register(picker.SelectedPath);
        return new { cancelled = false, root };
    }

    private static object RegisterRoot(string path)
    {
        string fullPath;
        try { fullPath = Path.GetFullPath(path); }
        catch (Exception ex) when (ex is ArgumentException or IOException or NotSupportedException)
        {
            throw new NativeHostException("invalid_path", "The folder path is invalid.");
        }

        DialogResult confirmation = MessageBox.Show(
            $"Allow PocketFiles to browse this folder and its non-linked children?\n\n{fullPath}",
            "Register folder with PocketFiles",
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Question,
            MessageBoxDefaultButton.Button2);

        if (confirmation != DialogResult.Yes)
            return new { cancelled = true, root = (RootEntry?)null };

        RootEntry root = RootManager.Register(fullPath);
        return new { cancelled = false, root };
    }

    private static object RemoveRoot(string rootId)
    {
        bool removed = RootManager.Remove(rootId);
        return new { removed };
    }

    private static object ListDirectory(System.Text.Json.JsonElement parameters)
    {
        string rootId = GetString(parameters, "rootId");
        string relativePath = GetOptionalString(parameters, "relativePath") ?? string.Empty;
        int offset = GetOptionalInt(parameters, "offset", 0, 0, 10_000_000);
        int limit = GetOptionalInt(parameters, "limit", DefaultPageSize, 1, MaxPageSize);

        RootEntry root = RootManager.Get(rootId);
        string directoryPath = ResolveApprovedDirectory(root, relativePath);

        var entries = new List<DirectoryItem>();
        try
        {
            foreach (string itemPath in Directory.EnumerateFileSystemEntries(directoryPath))
            {
                if (entries.Count >= MaxDirectoryEntries)
                    throw new NativeHostException("directory_too_large", $"This folder contains more than {MaxDirectoryEntries:N0} entries. Open a narrower folder to continue.");

                try
                {
                    FileAttributes attributes = File.GetAttributes(itemPath);
                    bool isDirectory = (attributes & FileAttributes.Directory) != 0;
                    bool isReparsePoint = (attributes & FileAttributes.ReparsePoint) != 0;
                    string name = Path.GetFileName(Path.TrimEndingDirectorySeparator(itemPath));
                    if (string.IsNullOrEmpty(name)) continue;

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

                    entries.Add(new DirectoryItem(
                        name,
                        isDirectory ? "directory" : "file",
                        childRelativePath.Replace('\\', '/'),
                        size,
                        modified,
                        isReparsePoint));
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { }
            }
        }
        catch (NativeHostException) { throw; }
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
            throw new NativeHostException("directory_read_failed", "Windows could not read this folder.");
        }

        entries.Sort((left, right) =>
        {
            int leftKind = left.Kind == "directory" ? 0 : 1;
            int rightKind = right.Kind == "directory" ? 0 : 1;
            int directoryComparison = leftKind.CompareTo(rightKind);
            if (directoryComparison != 0) return directoryComparison;
            return StringComparer.OrdinalIgnoreCase.Compare(left.Name, right.Name);
        });

        int safeOffset = Math.Min(offset, entries.Count);
        List<DirectoryItem> page = entries.Skip(safeOffset).Take(limit).ToList();
        bool hasMore = safeOffset + page.Count < entries.Count;
        return new
        {
            rootId = root.Id,
            relativePath = relativePath.Replace('\\', '/').Trim('/'),
            entries = page,
            totalCount = entries.Count,
            offset = safeOffset,
            nextOffset = hasMore ? safeOffset + page.Count : (int?)null,
            hasMore
        };
    }

    private static string ResolveApprovedDirectory(RootEntry root, string relativePath)
    {
        string current = root.Path;
        if (string.IsNullOrWhiteSpace(relativePath))
        {
            if (!Directory.Exists(current))
                throw new NativeHostException("root_unavailable", "The registered folder is not currently available.");
            return current;
        }

        string normalized = relativePath.Replace('\\', '/');
        if (Path.IsPathRooted(relativePath) || normalized.StartsWith('/') || normalized.Contains(':'))
            throw new NativeHostException("invalid_relative_path", "Only paths relative to the approved folder are accepted.");

        string[] segments = normalized.Split('/', StringSplitOptions.RemoveEmptyEntries);
        foreach (string segment in segments)
        {
            if (segment is "." or ".." || segment.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                throw new NativeHostException("invalid_relative_path", "The requested path contains an invalid folder name.");

            current = Path.GetFullPath(Path.Combine(current, segment));
            if (!IsWithinRoot(root.Path, current))
                throw new NativeHostException("path_outside_root", "The requested path is outside the approved folder.");
            if (!Directory.Exists(current))
                throw new NativeHostException("directory_not_found", "This folder does not exist or is unavailable.");

            FileAttributes attributes;
            try { attributes = File.GetAttributes(current); }
            catch (UnauthorizedAccessException)
            {
                throw new NativeHostException("access_denied", "Windows denied access to this folder.");
            }
            if ((attributes & FileAttributes.ReparsePoint) != 0)
                throw new NativeHostException("linked_directory_blocked", "PocketFiles will not follow a symbolic link, junction, or other reparse point outside the approved folder.");
        }

        return current;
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

    private static string GetString(System.Text.Json.JsonElement parameters, string name)
    {
        string? value = GetOptionalString(parameters, name);
        if (string.IsNullOrWhiteSpace(value))
            throw new NativeHostException("invalid_request", $"The '{name}' parameter is required.");
        return value;
    }

    private static string? GetOptionalString(System.Text.Json.JsonElement parameters, string name)
    {
        if (parameters.ValueKind != System.Text.Json.JsonValueKind.Object || !parameters.TryGetProperty(name, out var value)) return null;
        return value.ValueKind == System.Text.Json.JsonValueKind.String ? value.GetString() : null;
    }

    private static int GetOptionalInt(System.Text.Json.JsonElement parameters, string name, int fallback, int minimum, int maximum)
    {
        if (parameters.ValueKind != System.Text.Json.JsonValueKind.Object || !parameters.TryGetProperty(name, out var value)) return fallback;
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
}
