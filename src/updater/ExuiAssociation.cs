using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace ExtronExporter.Updater;

internal static class ExuiAssociation
{
    internal const string ProgId = "FigmaExtron.Exui";
    private const string Classes = @"Software\Classes\";
    private static string Command => $"\"{Application.ExecutablePath}\" --convert \"%1\"";

    public static void Register()
    {
        // Children launched from a virtualized MSIX app can inherit its package identity.
        // Their HKCU writes are visible inside that package, but not to Explorer.
        // Refuse a misleading success; registration must run from the ordinary desktop.
        uint packageNameLength = 0;
        if (GetCurrentPackageFullName(ref packageNameLength, IntPtr.Zero) != 15700) // APPMODEL_ERROR_NO_PACKAGE
            throw new InvalidOperationException("Регистрация из изолированного приложения недоступна Проводнику Windows. Откройте ярлык конвертера с рабочего стола или запустите его EXE через Проводник, затем нажмите «Открывать .exui этой утилитой».");

        using var existingExtension = Registry.ClassesRoot.OpenSubKey(".exui");
        string? existingHandler = existingExtension?.GetValue("") as string;
        using (var type = Registry.CurrentUser.CreateSubKey(Classes + ProgId))
        {
            type.SetValue("", "Figma → Extron Exporter — EXUI");
            using var icon = type.CreateSubKey("DefaultIcon");
            icon.SetValue("", $"\"{Application.ExecutablePath}\",0");
            using var command = type.CreateSubKey(@"shell\open\command");
            command.SetValue("", Command);
        }
        using (var app = Registry.CurrentUser.CreateSubKey(Classes + @"Applications\Extron.LayoutUpdater.exe"))
        {
            app.SetValue("FriendlyAppName", "Figma → Extron — конвертер EXUI");
            using var supported = app.CreateSubKey("SupportedTypes");
            supported.SetValue(".exui", "");
            using var command = app.CreateSubKey(@"shell\open\command");
            command.SetValue("", Command);
        }
        using (var extension = Registry.CurrentUser.CreateSubKey(Classes + ".exui"))
        {
            // Preserve an existing handler and Windows' protected UserChoice.
            if (string.IsNullOrEmpty(existingHandler)) extension.SetValue("", ProgId);
            using var openWith = extension.CreateSubKey("OpenWithProgids");
            openWith.SetValue(ProgId, "");
        }
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero); // SHCNE_ASSOCCHANGED
    }

    public static void Unregister()
    {
        // An older copy must not remove the registration of a newer installation.
        using (var command = Registry.CurrentUser.OpenSubKey(Classes + ProgId + @"\shell\open\command"))
            if (!string.Equals(command?.GetValue("") as string, Command, StringComparison.OrdinalIgnoreCase)) return;
        using (var extension = Registry.CurrentUser.OpenSubKey(Classes + ".exui", writable: true))
        {
            if (extension?.GetValue("") as string == ProgId) extension.DeleteValue("", false);
            using var openWith = extension?.OpenSubKey("OpenWithProgids", writable: true);
            openWith?.DeleteValue(ProgId, false);
        }
        Registry.CurrentUser.DeleteSubKeyTree(Classes + ProgId, throwOnMissingSubKey: false);
        const string appKey = Classes + @"Applications\Extron.LayoutUpdater.exe";
        bool ownsApp;
        using (var command = Registry.CurrentUser.OpenSubKey(appKey + @"\shell\open\command"))
            ownsApp = string.Equals(command?.GetValue("") as string, Command, StringComparison.OrdinalIgnoreCase);
        if (ownsApp) Registry.CurrentUser.DeleteSubKeyTree(appKey, throwOnMissingSubKey: false);
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetCurrentPackageFullName(ref uint packageFullNameLength, IntPtr packageFullName);

    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(uint eventId, uint flags, IntPtr item1, IntPtr item2);
}
