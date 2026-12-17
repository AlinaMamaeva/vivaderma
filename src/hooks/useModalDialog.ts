import { useEffect, useRef, type RefObject } from 'react'

export function useModalDialog(open: boolean, initialFocus: RefObject<HTMLElement | null>, returnFocus?: RefObject<HTMLElement | null>) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!open || !dialog) return

    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    dialog.showModal()
    document.body.style.overflow = 'hidden'
    initialFocus.current?.focus()

    return () => {
      dialog.close()
      document.body.style.overflow = previousOverflow
      const target = returnFocus?.current ?? previousFocus
      if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true })
    }
  }, [open, initialFocus, returnFocus])

  return dialogRef
}
