import { useRef, useState } from 'react';
import type { DragEvent } from 'react';

/**
 * Drag-and-drop onto the composer. A depth counter tells a move between child
 * elements (which fires leave and enter together) from a real exit.
 */
export function useFileDrop(
  addFiles: (files: File[]) => void,
  controlsDisabled: boolean,
): {
  dragging: boolean;
  onDragEnter: (event: DragEvent<HTMLDivElement>) => void;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDragLeave: (event: DragEvent<HTMLDivElement>) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
} {
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (controlsDisabled) return;
    dragDepth.current += 1;
    setDragging(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!controlsDisabled) event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (controlsDisabled) return;
    addFiles(Array.from(event.dataTransfer.files));
  };

  return { dragging, onDragEnter, onDragOver, onDragLeave, onDrop };
}
