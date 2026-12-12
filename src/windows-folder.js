// Windows: the folder window File Explorer itself uses, with its address bar, search and pinned folders.
// The PowerShell that ships with Windows offers only the small folder tree of older Windows by name, so
// the newer window is asked for through the system's own interface for it. If that cannot be built on
// this computer, the small tree opens instead. The owner window stays on top, or either can open behind
// the terminal.
export const WINDOWS_FOLDER_WINDOW = (title) => `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
$p = $null
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class NascRoomsFileOpenDialog {}
[ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface INascRoomsFileDialog {
  [PreserveSig] int Show(IntPtr owner);
  void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
  void SetOptions(uint options); void GetOptions(out uint options);
  void SetDefaultFolder(); void SetFolder(); void GetFolder(); void GetCurrentSelection(); void SetFileName(); void GetFileName();
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
  void SetOkButtonLabel(); void SetFileNameLabel();
  void GetResult(out INascRoomsShellItem item);
}
[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface INascRoomsShellItem {
  void BindToHandler(); void GetParent();
  void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
}
public static class NascRoomsPick {
  public static bool Shown;
  public static string Folder(string title, IntPtr owner) {
    var d = (INascRoomsFileDialog)new NascRoomsFileOpenDialog();
    uint options; d.GetOptions(out options);
    d.SetOptions(options | 0x20 | 0x40); // folders only, and only ones with a path on a disk
    d.SetTitle(title);
    Shown = true;
    if (d.Show(owner) != 0) return null; // closed without a pick
    INascRoomsShellItem item; d.GetResult(out item);
    string path; item.GetDisplayName(0x80058000, out path); // its path on the disk
    return path;
  }
}
'@
  $p = [NascRoomsPick]::Folder('${title}', $o.Handle)
} catch {
  if (('NascRoomsPick' -as [type]) -and [NascRoomsPick]::Shown) { exit 1 } # the window was up: no second one
  $d = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{ Description = '${title}'; ShowNewFolderButton = $false }
  if ($d.ShowDialog($o) -eq 'OK') { $p = $d.SelectedPath }
}
if ($p) { [Console]::Out.Write($p) }
`;
