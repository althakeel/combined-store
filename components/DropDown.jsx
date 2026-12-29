'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

function useMenuPosition(open, buttonRef, minWidth = 180) {
  const [box, setBox] = useState(null);

  useEffect(() => {
    if (!open) return undefined;

    function place() {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      const gap = 6;
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
      const maxHeight = Math.max(140, Math.min(280, openUp ? spaceAbove : spaceBelow));
      setBox({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, minWidth) - 8)),
        width: Math.max(rect.width, minWidth),
        top: openUp ? undefined : rect.bottom + gap,
        bottom: openUp ? window.innerHeight - rect.top + gap : undefined,
        maxHeight,
      });
    }

    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, buttonRef, minWidth]);

  return box;
}

function useDismiss(open, setOpen, buttonRef, menuRef) {
  useEffect(() => {
    if (!open) return undefined;
    function onPointer(event) {
      if (buttonRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
      setOpen(false);
    }
    function onKey(event) {
      if (event.key === 'Escape') setOpen(false);
    }
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen, buttonRef, menuRef]);
}

export default function DropDown({
  value,
  onChange,
  options,
  placeholder = 'Select',
  searchable = false,
  disabled = false,
  ariaLabel,
  menuWidth,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const box = useMenuPosition(open, buttonRef, menuWidth);
  const menuId = useId();
  useDismiss(open, setOpen, buttonRef, menuRef);

  const selected = options.find((option) => String(option.value) === String(value));
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? options.filter((option) => `${option.label} ${option.hint || ''}`.toLowerCase().includes(needle))
    : options;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="drop-btn"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={menuId}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{selected?.label || placeholder}</span>
        <i aria-hidden="true" />
      </button>
      {open && box ? createPortal(
        <div
          ref={menuRef}
          id={menuId}
          className="drop-menu"
          role="listbox"
          style={{
            left: box.left,
            width: box.width,
            top: box.top,
            bottom: box.bottom,
            maxHeight: box.maxHeight,
          }}
        >
          {searchable ? (
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
            />
          ) : null}
          {visible.map((option) => (
            <button
              key={String(option.value)}
              type="button"
              role="option"
              aria-selected={String(option.value) === String(value)}
              className={String(option.value) === String(value) ? 'active' : ''}
              onClick={() => {
                onChange(option.value);
                setQuery('');
                setOpen(false);
              }}
            >
              <b>{option.label}</b>
              {option.hint ? <small>{option.hint}</small> : null}
            </button>
          ))}
          {!visible.length ? <p>No matches</p> : null}
        </div>,
        document.body,
      ) : null}
    </>
  );
}

export function MultiDropDown({
  values,
  onChange,
  options,
  placeholder = 'Choose',
  searchable = true,
  ariaLabel,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const box = useMenuPosition(open, buttonRef);
  const menuId = useId();
  useDismiss(open, setOpen, buttonRef, menuRef);

  const selected = options.filter((option) => values.includes(option.value));
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? options.filter((option) => `${option.label} ${option.hint || ''}`.toLowerCase().includes(needle))
    : options;

  function toggle(nextValue) {
    onChange(values.includes(nextValue) ? values.filter((value) => value !== nextValue) : [...values, nextValue]);
  }

  return (
    <div className="drop-multi">
      <button
        ref={buttonRef}
        type="button"
        className="drop-btn"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{selected.length ? `${selected.length} selected` : placeholder}</span>
        <i aria-hidden="true" />
      </button>
      {selected.length ? (
        <div className="drop-chips">
          {selected.map((option) => (
            <button key={option.value} type="button" onClick={() => toggle(option.value)}>
              {option.label}
              <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      ) : null}
      {open && box ? createPortal(
        <div
          ref={menuRef}
          id={menuId}
          className="drop-menu"
          role="listbox"
          aria-multiselectable="true"
          style={{
            left: box.left,
            width: Math.max(box.width, 280),
            top: box.top,
            bottom: box.bottom,
            maxHeight: box.maxHeight,
          }}
        >
          {searchable ? (
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
            />
          ) : null}
          {visible.map((option) => {
            const checked = values.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={checked}
                className={checked ? 'active' : ''}
                onClick={() => toggle(option.value)}
              >
                <b>{checked ? '✓ ' : ''}{option.label}</b>
                {option.hint ? <small>{option.hint}</small> : null}
              </button>
            );
          })}
          {!visible.length ? <p>No matches</p> : null}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
