import { apiClient } from './client'
import './staff.scss'

type Prompt = { title: string; hint: string; manual?: string; qr?: string; codes?: string[]; recovery?: boolean; grant?: boolean }
let open = false

// Native modal provides focus containment, Escape and focus restoration.
// Sensitive values live only in the open dialog and the current request.
export function promptStaff<T>(options: Prompt, submit: (value: string) => Promise<T>) {
  return new Promise<T>((resolve, reject) => {
    if (open) return reject(new Error('Verification already in progress'))
    open = true
    const dialog = document.createElement('dialog')
    dialog.className = 'staff-check'
    dialog.setAttribute('aria-label', options.title)
    const form = document.createElement('form')
    dialog.append(form)
    function add<K extends keyof HTMLElementTagNameMap>(name: K, text = '') {
      const node = document.createElement(name)
      node.textContent = text
      form.append(node)
      return node
    }
    add('h2', options.title)
    add('p', options.hint)
    if (options.manual && options.qr?.startsWith('data:image/png;base64,')) {
      const image = add('img')
      image.alt = 'Scan with your authenticator app'
      image.src = options.qr
      add('code', options.manual)
    }
    options.codes?.forEach(code => add('code', code))
    const input = document.createElement('input')
    if (!options.codes) {
      const label = add('label', options.grant ? 'Enrollment authorization' : 'Six-digit code')
      input.required = true
      input.type = options.grant ? 'password' : 'text'
      input.autocomplete = options.grant ? 'off' : 'one-time-code'
      input.inputMode = options.grant ? 'text' : 'numeric'
      input.pattern = options.grant ? '[a-f0-9]{64}' : '[0-9]{6}'
      label.append(input)
      if (options.recovery) {
        const toggle = add('button', 'Use a recovery code')
        toggle.type = 'button'
        toggle.onclick = () => {
          const recovery = input.inputMode === 'numeric'
          input.inputMode = recovery ? 'text' : 'numeric'
          input.pattern = recovery ? '[a-f0-9]{32}' : '[0-9]{6}'
          input.value = ''
          label.firstChild!.textContent = recovery ? 'Recovery code' : 'Six-digit code'
          toggle.textContent = recovery ? 'Use authenticator' : 'Use a recovery code'
          input.focus()
        }
      }
    }
    const error = add('p')
    error.role = 'alert'
    const confirm = add('button', options.codes ? 'I saved my codes' : 'Continue')
    confirm.type = 'submit'
    const cancel = add('button', 'Cancel')
    cancel.type = 'button'
    cancel.hidden = !!options.codes
    const invalidate = () => {
      if (!dialog.isConnected) return
      close()
      reject(new Error('Verification cancelled'))
    }
    const exits = ['pagehide', 'popstate', 'staff-expired', 'staff-close']
    const close = () => {
      exits.forEach(name => window.removeEventListener(name, invalidate))
      open = false
      input.value = ''
      dialog.close()
      dialog.replaceChildren()
      dialog.remove()
    }
    exits.forEach(name => window.addEventListener(name, invalidate))
    cancel.onclick = invalidate
    dialog.oncancel = event => { event.preventDefault(); if (!confirm.disabled && !options.codes) cancel.click() }
    form.onsubmit = async event => {
      event.preventDefault()
      if (confirm.disabled) return
      confirm.disabled = cancel.disabled = true
      form.setAttribute('aria-busy','true')
      confirm.textContent = 'Checking…'
      try {
        const result = await submit(input.value.trim())
        if (!dialog.isConnected) return
        close()
        resolve(result)
      } catch {
        if (!dialog.isConnected) return
        input.value = ''
        error.textContent = 'Verification failed. Try a new code or cancel and restart sign-in.'
        confirm.disabled = cancel.disabled = false
        confirm.textContent = 'Continue'
        form.removeAttribute('aria-busy')
        input.select()
      }
    }
    document.body.append(dialog)
    dialog.showModal()
    if (!options.codes) input.focus()
  })
}

export function showCodes(codes: string[]) {
  return promptStaff({ title: 'Save your recovery codes', codes,
    hint: 'Store these privately offline. Each works once. You cannot view them again.' }, async () => undefined)
}

export function verifyScope(scope: string, actor: string) {
  return promptStaff({ title: 'Confirm your identity', hint: 'Enter a fresh authenticator code. If you just used one, wait for the next code.' },
    code => apiClient.post('/auth/staff/step', { code, scope }, { headers: { 'X-Step-Actor': actor } }))
}
