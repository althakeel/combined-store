'use client';

import { useRef, useState } from 'react';

const VIDEO = /\.(mp4|webm|mov|m4v|avi)(\?|#|$)/i;

function moved(list, from, to) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export default function MediaGallery({ images, urls, editable, ratio = '1:1', onChange }) {
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);

  function move(from, to) {
    if (from === to || to < 0 || to >= urls.length) return;
    onChange({ images: moved(images, from, to), imageUrls: moved(urls, from, to) });
  }

  function update(next) {
    dragRef.current = next;
    setDrag(next);
  }

  function onPointerDown(event, index) {
    if (!editable || event.button !== 0 || event.target.closest('button')) return;
    if (event.pointerType === 'touch' && !event.target.closest('.media-slot')) return;
    const pointer = { from: index, to: index, x: event.clientX, y: event.clientY, active: false, dx: 0, dy: 0 };
    dragRef.current = pointer;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event) {
    const current = dragRef.current;
    if (!current) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.active && Math.hypot(dx, dy) < 6) return;
    const under = document.elementsFromPoint(event.clientX, event.clientY)
      .map((node) => node.closest?.('[data-media-index]'))
      .find((node) => node && Number(node.dataset.mediaIndex) !== current.from);
    const self = event.currentTarget.getBoundingClientRect();
    const overSelf = event.clientX >= self.left - dx && event.clientX <= self.right - dx && event.clientY >= self.top - dy && event.clientY <= self.bottom - dy;
    update({ ...current, active: true, dx, dy, to: under ? Number(under.dataset.mediaIndex) : overSelf ? current.from : current.to });
  }

  function onPointerUp() {
    const current = dragRef.current;
    update(null);
    if (current?.active) move(current.from, current.to);
  }

  if (!urls.length) return null;
  return (
    <div className="media-grid">
      {urls.map((url, index) => {
        const dragging = drag?.from === index;
        const target = drag && drag.to === index && drag.from !== index;
        return (
          <div
            key={`${url}-${index}`}
            data-media-index={index}
            className={`media-card${editable ? ' sortable' : ''}${dragging ? ' dragging' : ''}${target ? ' target' : ''}`}
            style={dragging ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : undefined}
            onPointerDown={(event) => onPointerDown(event, index)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => update(null)}
            tabIndex={editable ? 0 : undefined}
            aria-label={`Image ${index + 1}${index === 0 ? ', main image' : ''}`}
            onKeyDown={(event) => {
              if (!editable || event.target !== event.currentTarget) return;
              const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
              if (!step || index + step < 0 || index + step >= urls.length) return;
              event.preventDefault();
              const grid = event.currentTarget.parentElement;
              move(index, index + step);
              requestAnimationFrame(() => grid.querySelector(`[data-media-index="${index + step}"]`)?.focus());
            }}
          >
            <div className="media-frame" style={{ aspectRatio: String(ratio).replace(':', ' / ') }}>
              {VIDEO.test(url) ? <video src={url} muted /> : <img src={url} alt="" draggable={false} />}
              <span className={`media-slot${index === 0 ? ' main-slot' : ''}`}>{index === 0 ? 'Main' : index + 1}</span>
              {editable ? (
                <button type="button" className="media-remove" aria-label={`Remove image ${index + 1}`} title="Remove" onClick={() => onChange({
                  images: images.filter((_, i) => i !== index),
                  imageUrls: urls.filter((_, i) => i !== index),
                })}>×</button>
              ) : null}
            </div>
            {editable ? (
              <div className="media-tools">
                <button type="button" aria-label={`Move image ${index + 1} earlier`} disabled={index === 0} onClick={() => move(index, index - 1)}>‹</button>
                <button type="button" disabled={index === 0} onClick={() => move(index, 0)}>{index === 0 ? 'Cover' : 'Set main'}</button>
                <button type="button" aria-label={`Move image ${index + 1} later`} disabled={index === urls.length - 1} onClick={() => move(index, index + 1)}>›</button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
