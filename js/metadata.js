/* ==========================================================================
   AURA · Metadata & ID3v2 Parser (Monochrome Edition)
   Extrae título, artista, álbum, duración y carátula embebida sin librerías
   externas.
   ========================================================================== */

(function (global) {
  "use strict";

  function parseFilename(filename) {
    const base = String(filename || "Pista sin título")
      .replace(/\.[^/.]+$/, "")
      .replace(/_/g, " ")
      .replace(/^\d{1,3}[\s.\-_]+/, "")
      .trim();

    const parts = base.split(/\s+[-–—]\s+/);
    if (parts.length >= 2) {
      return {
        artist: parts[0].trim(),
        title: parts.slice(1).join(" - ").trim(),
      };
    }

    return {
      artist: "Artista",
      title: base || "Pista sin título",
    };
  }

  function getFormatLabel(file) {
    const name = file.name || "";
    const ext = name.includes(".") ? name.split(".").pop().toUpperCase() : "";
    if (ext && ext.length <= 5) return ext;
    if (file.type && file.type.includes("/")) {
      return file.type.split("/")[1].replace("mpeg", "MP3").toUpperCase();
    }
    return "AUDIO";
  }

  function decodeID3Text(bytes, encoding) {
    if (!bytes || bytes.length === 0) return "";
    try {
      if (encoding === 0) {
        return new TextDecoder("iso-8859-1").decode(bytes).replace(/\0+$/g, "").trim();
      }
      if (encoding === 1) {
        if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
          return new TextDecoder("utf-16be").decode(bytes.subarray(2)).replace(/\0+$/g, "").trim();
        }
        if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
          return new TextDecoder("utf-16le").decode(bytes.subarray(2)).replace(/\0+$/g, "").trim();
        }
        return new TextDecoder("utf-16le").decode(bytes).replace(/\0+$/g, "").trim();
      }
      if (encoding === 2) {
        return new TextDecoder("utf-16be").decode(bytes).replace(/\0+$/g, "").trim();
      }
      return new TextDecoder("utf-8").decode(bytes).replace(/\0+$/g, "").trim();
    } catch (_err) {
      return "";
    }
  }

  function readSynchsafe(view, offset) {
    return (
      ((view.getUint8(offset) & 0x7f) << 21) |
      ((view.getUint8(offset + 1) & 0x7f) << 14) |
      ((view.getUint8(offset + 2) & 0x7f) << 7) |
      (view.getUint8(offset + 3) & 0x7f)
    );
  }

  function parseID3v2(buffer) {
    const result = { title: "", artist: "", album: "", pictureBlob: null };
    if (!buffer || buffer.byteLength < 10) return result;

    const view = new DataView(buffer);
    const headerId =
      String.fromCharCode(view.getUint8(0)) +
      String.fromCharCode(view.getUint8(1)) +
      String.fromCharCode(view.getUint8(2));

    if (headerId !== "ID3") return result;

    const version = view.getUint8(3);
    if (version !== 3 && version !== 4) return result;

    const flags = view.getUint8(5);
    const tagSize = readSynchsafe(view, 6);
    const endOffset = Math.min(buffer.byteLength, 10 + tagSize);

    let offset = 10;
    if ((flags & 0x40) !== 0 && offset + 4 <= endOffset) {
      const extSize = version === 4 ? readSynchsafe(view, offset) : view.getUint32(offset, false);
      offset += version === 4 ? extSize : extSize + 4;
    }

    const bytes = new Uint8Array(buffer);

    while (offset + 10 <= endOffset) {
      const frameId =
        String.fromCharCode(bytes[offset]) +
        String.fromCharCode(bytes[offset + 1]) +
        String.fromCharCode(bytes[offset + 2]) +
        String.fromCharCode(bytes[offset + 3]);

      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

      const frameSize =
        version === 4 ? readSynchsafe(view, offset + 4) : view.getUint32(offset + 4, false);

      if (frameSize <= 0 || offset + 10 + frameSize > endOffset) break;

      const dataStart = offset + 10;
      const frameData = bytes.subarray(dataStart, dataStart + frameSize);

      if (frameId === "TIT2" && frameData.length > 1) {
        result.title = decodeID3Text(frameData.subarray(1), frameData[0]);
      } else if (frameId === "TPE1" && frameData.length > 1) {
        result.artist = decodeID3Text(frameData.subarray(1), frameData[0]);
      } else if (frameId === "TALB" && frameData.length > 1) {
        result.album = decodeID3Text(frameData.subarray(1), frameData[0]);
      } else if (frameId === "APIC" && !result.pictureBlob && frameData.length > 4) {
        const encoding = frameData[0];
        let ptr = 1;
        let mimeEnd = ptr;
        while (mimeEnd < frameData.length && frameData[mimeEnd] !== 0) mimeEnd++;
        const mime =
          new TextDecoder("iso-8859-1").decode(frameData.subarray(ptr, mimeEnd)) || "image/jpeg";
        ptr = mimeEnd + 2;

        if (encoding === 1 || encoding === 2) {
          while (ptr + 1 < frameData.length && !(frameData[ptr] === 0 && frameData[ptr + 1] === 0)) {
            ptr += 2;
          }
          ptr += 2;
        } else {
          while (ptr < frameData.length && frameData[ptr] !== 0) ptr++;
          ptr += 1;
        }

        if (ptr < frameData.length) {
          result.pictureBlob = new Blob([frameData.subarray(ptr)], { type: mime });
        }
      }

      offset = dataStart + frameSize;
    }

    return result;
  }

  function compressCoverImage(pictureBlob) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(pictureBlob);
      const img = new Image();

      img.onload = () => {
        try {
          const targetSize = 300;
          const canvas = document.createElement("canvas");
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext("2d");

          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);

          const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
          URL.revokeObjectURL(url);
          resolve(dataUrl);
        } catch (_err) {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };

      img.src = url;
    });
  }

  function readAudioDuration(blob) {
    return new Promise((resolve) => {
      const tempAudio = document.createElement("audio");
      const url = URL.createObjectURL(blob);
      let settled = false;

      const finish = (seconds) => {
        if (settled) return;
        settled = true;
        URL.revokeObjectURL(url);
        resolve(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
      };

      tempAudio.preload = "metadata";
      tempAudio.onloadedmetadata = () => finish(tempAudio.duration);
      tempAudio.onerror = () => finish(0);
      setTimeout(() => finish(0), 5000);
      tempAudio.src = url;
    });
  }

  async function extractTrackMetadata(file) {
    const fallback = parseFilename(file.name);
    let id3 = { title: "", artist: "", album: "", pictureBlob: null };

    try {
      const slice = file.slice(0, Math.min(file.size, 2.5 * 1024 * 1024));
      const buffer = await slice.arrayBuffer();
      id3 = parseID3v2(buffer);
    } catch (_err) {
      // Fallback al nombre de archivo
    }

    const title = id3.title || fallback.title;
    const artist = id3.artist || fallback.artist;
    const album = id3.album || "";
    const coverDataUrl = id3.pictureBlob ? await compressCoverImage(id3.pictureBlob) : null;
    const duration = await readAudioDuration(file);

    return {
      id: `trk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      title,
      artist,
      album,
      duration,
      format: getFormatLabel(file),
      size: file.size || 0,
      addedAt: Date.now(),
      coverDataUrl,
    };
  }

  global.AURAMetadata = {
    extractTrackMetadata,
  };
})(window);
