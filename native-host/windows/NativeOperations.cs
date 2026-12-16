using System.Windows.Forms;

namespace PocketFiles.NativeHost;

internal static class NativeOperations
{
    private const int ProtocolVersion = 2;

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
            "listDirectory" => DirectoryListingManager.ListDirectory(parameters),
            "closeDirectoryCursor" => DirectoryListingManager.CloseCursor(parameters),
            "getMetadata" => WindowsFileOperations.GetMetadata(parameters),
            "openFile" => WindowsFileOperations.OpenFile(parameters),
            "runExecutable" => WindowsFileOperations.RunExecutable(parameters),
            "revealInExplorer" => WindowsFileOperations.RevealInExplorer(parameters),
            "copyToClipboard" => WindowsFileOperations.CopyToClipboard(parameters),
            "pasteFromClipboard" => WindowsFileManagement.PasteFromClipboard(parameters),
            "readFileChunk" => WindowsFileOperations.ReadFileChunk(parameters),
            "createZip" => WindowsFileOperations.CreateZip(parameters),
            "extractZip" => WindowsFileOperations.ExtractZip(parameters),
            "createFolder" => WindowsFileManagement.CreateFolder(parameters),
            "renameItem" => WindowsFileManagement.RenameItem(parameters),
            "moveItems" => WindowsFileManagement.MoveItems(parameters),
            "deleteItems" => WindowsFileManagement.DeleteItems(parameters),
            "beginFileWrite" => WindowsFileManagement.BeginFileWrite(parameters),
            "appendFileWriteChunk" => WindowsFileManagement.AppendFileWriteChunk(parameters),
            "finishFileWrite" => WindowsFileManagement.FinishFileWrite(parameters),
            "cancelFileWrite" => WindowsFileManagement.CancelFileWrite(parameters),
            "cancelSearch" => CancelSearch(parameters),
            _ => throw new NativeHostException("unknown_method", $"The method '{method}' is not supported by this native host.")
        };
    }

    private static object Handshake() => new
    {
        protocol = "pocketfiles.native",
        protocolVersion = ProtocolVersion,
        hostVersion = "1.0.0",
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
        maxPageSize = 250,
        directoryCursorPaging = true,
        filePreview = true,
        fileMetadata = true,
        openFile = true,
        runExecutable = true,
        runnableExecutableExtensions = new[] { ".exe", ".com", ".scr", ".bat", ".cmd" },
        revealInExplorer = true,
        nativeClipboardCopy = true,
        nativeClipboardPaste = true,
        clipboardFileDropFormat = true,
        preferredDropEffect = true,
        maximumClipboardPasteItems = 100,
        maximumClipboardPasteEntries = 100000,
        maximumClipboardPasteBytes = 10737418240,
        chunkedFileRead = true,
        zipCreation = true,
        zipExtraction = true,
        createFolder = true,
        renameItem = true,
        moveItems = true,
        deleteToRecycleBin = true,
        fileUpload = true,
        maximumUploadChunkBytes = 327680,
        maximumUploadFileBytes = 268435456,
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


}
