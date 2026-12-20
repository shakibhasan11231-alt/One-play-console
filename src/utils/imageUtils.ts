import { BLUEPRINT_LIMITS } from '../types/store';

/**
 * Compresses a gallery/camera image file client-side so it fits safely within
 * Firestore's Blueprint limit (SCREENSHOT_DATA_URL_MAX) even for tall high-res mobile screenshots.
 */
export async function compressScreenshotFromFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const maxW = 540;
        const maxH = 960;
        const initialScale = Math.min(1, maxW / img.width, maxH / img.height);
        let w = Math.max(1, Math.round(img.width * initialScale));
        let h = Math.max(1, Math.round(img.height * initialScale));

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Could not process image in browser.'));
          return;
        }

        const qualities = [0.74, 0.58, 0.44, 0.32];
        for (const q of qualities) {
          canvas.width = w;
          canvas.height = h;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', q);
          if (dataUrl.length <= BLUEPRINT_LIMITS.SCREENSHOT_DATA_URL_MAX) {
            URL.revokeObjectURL(url);
            resolve(dataUrl);
            return;
          }
          // Slightly shrink dimensions on next pass if still large
          w = Math.max(240, Math.round(w * 0.85));
          h = Math.max(240, Math.round(h * 0.85));
        }

        URL.revokeObjectURL(url);
        reject(new Error('Image is too complex to compress under 150 KB. Please choose a smaller screenshot.'));
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Unsupported or invalid image file: ${file.name}`));
    };

    img.src = url;
  });
}
