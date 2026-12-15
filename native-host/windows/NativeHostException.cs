namespace PocketFiles.NativeHost;

internal sealed class NativeHostException : Exception
{
    public string Code { get; }

    public NativeHostException(string code, string message) : base(message)
    {
        Code = code;
    }
}
