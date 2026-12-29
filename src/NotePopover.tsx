import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Components } from 'react-markdown'

type Note = { id: string; title: ReactNode; body: string; trigger: HTMLButtonElement }
const NoteContext = createContext<{ active: Note | null; toggle: (note: Note) => void } | null>(null)

export function NoteProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<Note | null>(null)
  const popup = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const card = popup.current
    if (!active || !card) return

    function position() {
      if (!card || !active) return
      const viewport = window.visualViewport
      const width = viewport?.width ?? document.documentElement.clientWidth
      const height = viewport?.height ?? window.innerHeight
      const left = viewport?.offsetLeft ?? 0
      const top = viewport?.offsetTop ?? 0
      const margin = 12
      card.style.maxWidth = `${Math.min(320, width * 0.9)}px`
      card.style.maxHeight = `${Math.max(0, height - margin * 2)}px`
      const anchor = active.trigger.getBoundingClientRect()
      const bounds = card.getBoundingClientRect()
      const x = Math.max(left + margin, Math.min(anchor.left, left + width - bounds.width - margin))
      const below = anchor.bottom + 8
      const y = below + bounds.height <= top + height - margin ? below : anchor.top - bounds.height - 8
      card.style.left = `${x}px`
      card.style.top = `${Math.max(top + margin, Math.min(y, top + height - bounds.height - margin))}px`
    }

    function outside(event: PointerEvent | FocusEvent) {
      if (event.target instanceof Node && !card?.contains(event.target) && !active?.trigger.contains(event.target)) setActive(null)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setActive(null)
      active?.trigger.focus({ preventScroll: true })
    }

    position()
    card.focus({ preventScroll: true })
    const observer = new ResizeObserver(position)
    observer.observe(card)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    window.visualViewport?.addEventListener('resize', position)
    window.visualViewport?.addEventListener('scroll', position)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      window.visualViewport?.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('scroll', position)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [active])

  return (
    <NoteContext.Provider value={{ active, toggle: note => setActive(previous => previous?.id === note.id ? null : note) }}>
      {children}
      {active && createPortal(
        <div ref={popup} id={active.id} role="dialog" tabIndex={-1} aria-labelledby={`${active.id}-title`} aria-describedby={`${active.id}-body`} className="note-popup">
          <h2 id={`${active.id}-title`} className="note-popup-title">{active.title}</h2>
          <p id={`${active.id}-body`} className="note-popup-body">{active.body}</p>
        </div>, document.body,
      )}
    </NoteContext.Provider>
  )
}

function NoteButton({ children, explanation }: { children: ReactNode; explanation: string }) {
  const context = useContext(NoteContext)
  const id = useId()
  const open = context?.active?.id === id
  return (
    <button type="button" className="note-trigger" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={event => context?.toggle({ id, title: children, body: explanation, trigger: event.currentTarget })}>
      {children}
    </button>
  )
}

export const MarkdownLink: Components['a'] = ({ href, title, children, node: _node, ...props }) => (
  href === '#note'
    ? <NoteButton explanation={title ?? ''}>{children}</NoteButton>
    : <a href={href} title={title} {...props}>{children}</a>
)
