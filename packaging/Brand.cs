// Build-time only. Replace the pinned Windows runtime's single US-English
// resource group with all sizes of the same icon used by the BrowserWindow,
// and store the hash that Electron compares with resources\app.asar.
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;

internal static class Brand
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr BeginUpdateResource(string path, bool deleteExisting);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool UpdateResource(IntPtr update, IntPtr type, IntPtr id, ushort language, byte[] data, uint size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool UpdateResource(IntPtr update, string type, string id, ushort language, byte[] data, uint size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool EndUpdateResource(IntPtr update, bool discard);

    private static void Put(IntPtr update, int type, int id, byte[] data)
    {
        if (!UpdateResource(update, (IntPtr)type, (IntPtr)id, 0x0409, data, (uint)data.Length))
            throw new Win32Exception();
    }

    private static void Main(string[] args)
    {
        byte[] icon = File.ReadAllBytes(args[1]);
        int count = BitConverter.ToUInt16(icon, 4);
        if (BitConverter.ToUInt32(icon, 0) != 0x00010000 || count == 0 || count > 32)
            throw new InvalidDataException("Expected a Pagoda ICO.");
        byte[] group = new byte[6 + count * 14];
        Buffer.BlockCopy(icon, 0, group, 0, 6);
        IntPtr update = BeginUpdateResource(args[0], false);
        if (update == IntPtr.Zero) throw new Win32Exception();
        bool discard = true;
        try
        {
            for (int index = 0; index < count; index++)
            {
                int item = 6 + index * 16;
                int size = BitConverter.ToInt32(icon, item + 8);
                int offset = BitConverter.ToInt32(icon, item + 12);
                if (size <= 0 || offset < 6 + count * 16 || size > icon.Length - offset)
                    throw new InvalidDataException("Invalid Pagoda icon entry.");
                byte[] image = new byte[size];
                Buffer.BlockCopy(icon, offset, image, 0, size);
                Put(update, 3, index + 1, image); // RT_ICON
                // A resource group stores a 16-bit resource ID instead of a file offset.
                Buffer.BlockCopy(icon, item, group, 6 + index * 14, 12);
                group[6 + index * 14 + 12] = (byte)(index + 1);
            }
            Put(update, 14, 1, group); // RT_GROUP_ICON
            byte[] integrity = File.ReadAllBytes(args[2]);
            if (!UpdateResource(update, "INTEGRITY", "ELECTRONASAR", 0x0409, integrity, (uint)integrity.Length))
                throw new Win32Exception();
            discard = false;
        }
        finally
        {
            if (!EndUpdateResource(update, discard) && !discard) throw new Win32Exception();
        }
    }
}
