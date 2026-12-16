using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace PocketFiles.NativeHost;

/// <summary>
/// Publishes and reads real Windows file-list clipboard data.
/// CF_HDROP is backed by movable global memory so the clipboard remains valid
/// after the Native Messaging host exits. Preferred DropEffect tells shell
/// targets that the operation is a copy, not a move.
/// </summary>
internal static class NativeClipboard
{
    private const uint CfHdrop = 15;
    private const uint GmemMoveable = 0x0002;
    private const uint GmemZeroInit = 0x0040;
    private const uint DropEffectCopy = 1;
    private const uint DropEffectMove = 2;
    private const uint DropEffectMask = 7;
    private const uint DragQueryFileAll = 0xFFFFFFFF;

    private static readonly uint PreferredDropEffectFormat = RegisterClipboardFormatW("Preferred DropEffect");
    private static readonly uint FileNameWideFormat = RegisterClipboardFormatW("FileNameW");

    // Keep a valid owner HWND alive for the native-host process lifetime. Clipboard
    // data is eagerly supplied as HGLOBAL (not delayed rendering), but retaining
    // the owner avoids leaving Windows with a destroyed owner window immediately
    // after publishing CF_HDROP.
    private static readonly Form ClipboardOwner = CreateClipboardOwner();

    [StructLayout(LayoutKind.Sequential)]
    private struct DropFiles
    {
        public uint FileListOffset;
        public int X;
        public int Y;
        public int NonClient;
        public int Wide;
    }

    internal sealed record ClipboardFileList(IReadOnlyList<string> Paths, uint PreferredDropEffect);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool OpenClipboard(IntPtr owner);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseClipboard();

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EmptyClipboard();

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetClipboardData(uint format, IntPtr memory);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr GetClipboardData(uint format);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "RegisterClipboardFormatW")]
    private static extern uint RegisterClipboardFormatW(string format);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GlobalLock(IntPtr memory);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalUnlock(IntPtr memory);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GlobalFree(IntPtr memory);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "DragQueryFileW")]
    private static extern uint DragQueryFileW(IntPtr dropHandle, uint fileIndex, StringBuilder? fileName, uint characters);

    public static object SetFileDropList(IReadOnlyCollection<string> paths)
    {
        string[] normalized = paths
            .Select(path => Path.GetFullPath(path))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (normalized.Length == 0)
            throw new NativeHostException("empty_selection", "Select at least one file or folder to copy.");

        foreach (string path in normalized)
        {
            if (!File.Exists(path) && !Directory.Exists(path))
                throw new NativeHostException("item_not_found", "A selected item no longer exists. Refresh the folder and try again.");
        }

        IntPtr dropMemory = IntPtr.Zero;
        IntPtr effectMemory = IntPtr.Zero;
        IntPtr fileNameMemory = IntPtr.Zero;
        bool opened = false;
        bool dropTransferred = false;
        bool effectTransferred = false;
        bool fileNameTransferred = false;

        try
        {
            dropMemory = AllocateDropFiles(normalized);
            effectMemory = AllocateBytes(BitConverter.GetBytes(DropEffectCopy));
            if (normalized.Length == 1 && File.Exists(normalized[0]))
                fileNameMemory = AllocateBytes(Encoding.Unicode.GetBytes(normalized[0] + "\0"));

            opened = OpenClipboardWithRetry(ClipboardOwner.Handle);
            if (!opened)
                throw new NativeHostException("clipboard_unavailable", "Windows could not open the clipboard. Close other clipboard tools and try again.");

            if (!EmptyClipboard())
                throw new NativeHostException("clipboard_unavailable", "Windows could not clear the clipboard before copying files.");

            if (SetClipboardData(CfHdrop, dropMemory) == IntPtr.Zero)
                throw new NativeHostException("clipboard_write_failed", Win32Message("Windows could not publish the selected file list to the clipboard."));
            dropTransferred = true; // Windows owns this HGLOBAL from this point on.

            bool preferredEffectSet = PreferredDropEffectFormat != 0 &&
                SetClipboardData(PreferredDropEffectFormat, effectMemory) != IntPtr.Zero;
            if (preferredEffectSet) effectTransferred = true;

            bool fileNameSet = false;
            if (fileNameMemory != IntPtr.Zero && FileNameWideFormat != 0)
            {
                fileNameSet = SetClipboardData(FileNameWideFormat, fileNameMemory) != IntPtr.Zero;
                if (fileNameSet) fileNameTransferred = true;
            }

            IntPtr verifiedDropHandle = GetClipboardData(CfHdrop);
            if (verifiedDropHandle == IntPtr.Zero)
                throw new NativeHostException("clipboard_verification_failed", "Windows accepted the clipboard write but did not expose the file-drop format.");
            string[] verifiedPaths = ReadOpenClipboardFilePaths(verifiedDropHandle, 500);
            if (verifiedPaths.Length != normalized.Length ||
                !verifiedPaths.SequenceEqual(normalized, StringComparer.OrdinalIgnoreCase))
                throw new NativeHostException("clipboard_verification_failed", "Windows accepted the clipboard data but the file list did not round-trip correctly.");

            var formats = new List<string> { "CF_HDROP" };
            if (preferredEffectSet) formats.Add("Preferred DropEffect");
            if (fileNameSet) formats.Add("FileNameW");

            return new
            {
                copied = true,
                verified = true,
                itemCount = verifiedPaths.Length,
                clipboardFormats = formats,
                preferredDropEffect = preferredEffectSet ? "copy" : "unspecified"
            };
        }
        finally
        {
            if (opened) CloseClipboard();
            if (!dropTransferred && dropMemory != IntPtr.Zero) GlobalFree(dropMemory);
            if (!effectTransferred && effectMemory != IntPtr.Zero) GlobalFree(effectMemory);
            if (!fileNameTransferred && fileNameMemory != IntPtr.Zero) GlobalFree(fileNameMemory);
        }
    }

    public static ClipboardFileList ReadFileDropList(int maximumItems)
    {
        if (!OpenClipboardWithRetry(ClipboardOwner.Handle))
            throw new NativeHostException("clipboard_unavailable", "Windows could not read the clipboard. Try again.");

        try
        {
            IntPtr dropHandle = GetClipboardData(CfHdrop);
            if (dropHandle == IntPtr.Zero)
                return new ClipboardFileList(Array.Empty<string>(), 0);

            string[] paths = ReadOpenClipboardFilePaths(dropHandle, maximumItems);
            uint effect = 0;
            if (PreferredDropEffectFormat != 0)
            {
                IntPtr effectHandle = GetClipboardData(PreferredDropEffectFormat);
                if (effectHandle != IntPtr.Zero)
                {
                    IntPtr pointer = GlobalLock(effectHandle);
                    if (pointer != IntPtr.Zero)
                    {
                        try { effect = unchecked((uint)Marshal.ReadInt32(pointer)) & DropEffectMask; }
                        finally { GlobalUnlock(effectHandle); }
                    }
                }
            }
            return new ClipboardFileList(paths, effect);
        }
        finally
        {
            CloseClipboard();
        }
    }

    private static Form CreateClipboardOwner()
    {
        var owner = new Form
        {
            FormBorderStyle = FormBorderStyle.None,
            ShowInTaskbar = false,
            StartPosition = FormStartPosition.Manual,
            Location = new System.Drawing.Point(-32000, -32000),
            Size = new System.Drawing.Size(1, 1),
            Opacity = 0
        };
        _ = owner.Handle; // Create a valid owner HWND without showing a window.
        return owner;
    }

    private static bool OpenClipboardWithRetry(IntPtr owner)
    {
        for (int attempt = 0; attempt < 10; attempt++)
        {
            if (OpenClipboard(owner)) return true;
            Thread.Sleep(50);
        }
        return false;
    }

    private static IntPtr AllocateDropFiles(IEnumerable<string> paths)
    {
        string payload = string.Join('\0', paths) + "\0\0";
        byte[] encodedPaths = Encoding.Unicode.GetBytes(payload);
        int headerSize = Marshal.SizeOf<DropFiles>();
        IntPtr memory = AllocateGlobal(checked((uint)(headerSize + encodedPaths.Length)));
        IntPtr pointer = GlobalLock(memory);
        if (pointer == IntPtr.Zero)
        {
            GlobalFree(memory);
            throw new NativeHostException("clipboard_memory_error", Win32Message("Windows could not prepare file clipboard data."));
        }

        try
        {
            var header = new DropFiles
            {
                FileListOffset = (uint)headerSize,
                X = 0,
                Y = 0,
                NonClient = 0,
                Wide = 1
            };
            Marshal.StructureToPtr(header, pointer, false);
            Marshal.Copy(encodedPaths, 0, IntPtr.Add(pointer, headerSize), encodedPaths.Length);
        }
        catch
        {
            GlobalUnlock(memory);
            GlobalFree(memory);
            throw;
        }
        GlobalUnlock(memory);
        return memory;
    }

    private static IntPtr AllocateBytes(byte[] bytes)
    {
        IntPtr memory = AllocateGlobal(checked((uint)bytes.Length));
        IntPtr pointer = GlobalLock(memory);
        if (pointer == IntPtr.Zero)
        {
            GlobalFree(memory);
            throw new NativeHostException("clipboard_memory_error", Win32Message("Windows could not prepare clipboard metadata."));
        }
        try { Marshal.Copy(bytes, 0, pointer, bytes.Length); }
        catch
        {
            GlobalUnlock(memory);
            GlobalFree(memory);
            throw;
        }
        GlobalUnlock(memory);
        return memory;
    }

    private static IntPtr AllocateGlobal(uint bytes)
    {
        IntPtr memory = GlobalAlloc(GmemMoveable | GmemZeroInit, new UIntPtr(bytes));
        if (memory == IntPtr.Zero)
            throw new NativeHostException("clipboard_memory_error", Win32Message("Windows could not allocate clipboard memory."));
        return memory;
    }

    private static string[] ReadOpenClipboardFilePaths(IntPtr dropHandle, int maximumItems)
    {
        uint count = DragQueryFileW(dropHandle, DragQueryFileAll, null, 0);
        if (count > maximumItems)
            throw new NativeHostException("clipboard_item_limit", $"The clipboard contains more than {maximumItems:N0} items. Copy fewer items and try again.");

        var paths = new List<string>((int)count);
        for (uint index = 0; index < count; index++)
        {
            uint length = DragQueryFileW(dropHandle, index, null, 0);
            if (length == 0) continue;
            var buffer = new StringBuilder(checked((int)length + 1));
            uint copied = DragQueryFileW(dropHandle, index, buffer, (uint)buffer.Capacity);
            if (copied == 0 || string.IsNullOrWhiteSpace(buffer.ToString())) continue;
            paths.Add(buffer.ToString());
        }
        return paths.ToArray();
    }

    private static string Win32Message(string fallback)
    {
        int error = Marshal.GetLastWin32Error();
        return error == 0 ? fallback : $"{fallback} (Windows error {error}: {new Win32Exception(error).Message})";
    }
}
