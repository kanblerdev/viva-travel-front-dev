"use client";

import { useEffect, useRef } from "react";

/**
 * Ctrl+V de archivos en cualquier parte de la pantalla: una captura recién
 * tomada o una imagen copiada. Un pegado de texto sigue su curso normal.
 */
export function usePasteFiles(onFiles: (files: File[]) => void) {
  const handler = useRef(onFiles);
  handler.current = onFiles;

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const files = Array.from(event.clipboardData?.items ?? [])
        .filter((item) => item.kind === "file")
        .map((item) => item.getAsFile())
        .filter((file): file is File => Boolean(file));
      if (files.length === 0) return;
      event.preventDefault();
      handler.current(files);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);
}
