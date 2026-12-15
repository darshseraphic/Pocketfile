using System.Runtime.InteropServices;

namespace PocketFiles.NativeHost;

// Minimal COM declarations for the Windows Search API. Method order mirrors
// SearchAdmin.idl, SearchCatalog.idl and SearchQuery.idl in the Windows SDK.
[ComImport]
[Guid("7D096C5F-AC08-4F1F-BEB7-5C22C517CE39")]
[ClassInterface(ClassInterfaceType.None)]
internal class CSearchManager
{
}

[ComImport]
[Guid("AB310581-AC80-11D1-8DF3-00C04FB6EF69")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface ISearchManager
{
    [PreserveSig] int GetIndexerVersionStr(out IntPtr version);
    [PreserveSig] int GetIndexerVersion(out uint major, out uint minor);
    [PreserveSig] int GetParameter([MarshalAs(UnmanagedType.LPWStr)] string name, out IntPtr value);
    [PreserveSig] int SetParameter([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr value);
    [PreserveSig] int GetProxyName(out IntPtr proxyName);
    [PreserveSig] int GetBypassList(out IntPtr bypassList);
    [PreserveSig] int SetProxy(int access, [MarshalAs(UnmanagedType.Bool)] bool localBypass, uint port,
        [MarshalAs(UnmanagedType.LPWStr)] string? proxyName,
        [MarshalAs(UnmanagedType.LPWStr)] string? bypassList);
    [PreserveSig] int GetCatalog([MarshalAs(UnmanagedType.LPWStr)] string catalogName,
        [MarshalAs(UnmanagedType.Interface)] out ISearchCatalogManager catalogManager);
}

[ComImport]
[Guid("AB310581-AC80-11D1-8DF3-00C04FB6EF50")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface ISearchCatalogManager
{
    [PreserveSig] int GetName(out IntPtr name);
    [PreserveSig] int GetParameter();
    [PreserveSig] int SetParameter();
    [PreserveSig] int GetCatalogStatus(out int status, out int pausedReason);
    [PreserveSig] int Reset();
    [PreserveSig] int Reindex();
    [PreserveSig] int ReindexMatchingUrls();
    [PreserveSig] int ReindexSearchRoot();
    [PreserveSig] int PutConnectTimeout(uint timeout);
    [PreserveSig] int GetConnectTimeout(out uint timeout);
    [PreserveSig] int PutDataTimeout(uint timeout);
    [PreserveSig] int GetDataTimeout(out uint timeout);
    [PreserveSig] int GetNumberOfItems(out int count);
    [PreserveSig] int GetNumberOfItemsToIndex(out int incremental, out int notificationQueue, out int highPriorityQueue);
    [PreserveSig] int GetUrlBeingIndexed(out IntPtr url);
    [PreserveSig] int GetUrlIndexingState();
    [PreserveSig] int GetPersistentItemsChangedSink();
    [PreserveSig] int RegisterViewForNotification();
    [PreserveSig] int GetItemsChangedSink();
    [PreserveSig] int UnregisterViewForNotification(uint cookie);
    [PreserveSig] int SetExtensionClusion();
    [PreserveSig] int EnumerateExcludedExtensions(out IntPtr extensions);
    [PreserveSig] int GetQueryHelper([MarshalAs(UnmanagedType.Interface)] out ISearchQueryHelper queryHelper);
}

[ComImport]
[Guid("AB310581-AC80-11D1-8DF3-00C04FB6EF63")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface ISearchQueryHelper
{
    [PreserveSig]
    int GetConnectionString(out IntPtr connectionString);

    [PreserveSig] int PutQueryContentLocale(uint lcid);
    [PreserveSig] int GetQueryContentLocale(out uint lcid);
    [PreserveSig] int PutQueryKeywordLocale(uint lcid);
    [PreserveSig] int GetQueryKeywordLocale(out uint lcid);
    [PreserveSig] int PutQueryTermExpansion(int expansion);
    [PreserveSig] int GetQueryTermExpansion(out int expansion);
    [PreserveSig] int PutQuerySyntax(int syntax);
    [PreserveSig] int GetQuerySyntax(out int syntax);
    [PreserveSig] int PutQueryContentProperties([MarshalAs(UnmanagedType.LPWStr)] string properties);
    [PreserveSig] int GetQueryContentProperties([MarshalAs(UnmanagedType.LPWStr)] out string properties);
    [PreserveSig] int PutQuerySelectColumns([MarshalAs(UnmanagedType.LPWStr)] string columns);
    [PreserveSig] int GetQuerySelectColumns([MarshalAs(UnmanagedType.LPWStr)] out string columns);
    [PreserveSig] int PutQueryWhereRestrictions([MarshalAs(UnmanagedType.LPWStr)] string restrictions);
    [PreserveSig] int GetQueryWhereRestrictions([MarshalAs(UnmanagedType.LPWStr)] out string restrictions);
    [PreserveSig] int PutQuerySorting([MarshalAs(UnmanagedType.LPWStr)] string sorting);
    [PreserveSig] int GetQuerySorting([MarshalAs(UnmanagedType.LPWStr)] out string sorting);
    [PreserveSig] int GenerateSqlFromUserQuery(
        [MarshalAs(UnmanagedType.LPWStr)] string query,
        out IntPtr sql);
    [PreserveSig] int WriteProperties();
    [PreserveSig] int PutQueryMaxResults(int maxResults);
    [PreserveSig] int GetQueryMaxResults(out int maxResults);
}
