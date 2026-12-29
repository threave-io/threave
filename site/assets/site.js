const menu = document.querySelector('.menu')
const nav = document.querySelector('#nav')
const closeMenu = () => {
  menu.setAttribute('aria-expanded', 'false')
  nav.classList.remove('open')
}
menu.hidden = false
menu.addEventListener('click', () => {
  menu.setAttribute('aria-expanded', String(nav.classList.toggle('open')))
})
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) closeMenu()
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && nav.classList.contains('open')) {
    closeMenu()
    menu.focus()
  }
})

for (const button of document.querySelectorAll('[data-copy]')) {
  button.hidden = false
  button.addEventListener('click', async () => {
    const code = document.getElementById(button.dataset.copy)
    try {
      await navigator.clipboard.writeText(code.textContent.trim())
      button.textContent = 'Copied'
    } catch {
      window.getSelection().selectAllChildren(code)
      button.textContent = 'Select and copy'
    }
    setTimeout(() => { button.textContent = 'Copy' }, 2000)
  })
}

const local = document.querySelector('#local')
if (local) {
  const reveal = () => {
    if (location.hash === '#local') local.open = true
  }
  reveal()
  window.addEventListener('hashchange', reveal)
}

const steps = document.querySelectorAll('.steps details')
for (const step of steps) {
  step.querySelector('summary').addEventListener('click', event => {
    if (step.open) event.preventDefault()
    else for (const other of steps) other.open = false
  })
}

const dialog = document.querySelector('dialog')
if (dialog?.showModal) {
  const video = dialog.querySelector('video')
  const image = dialog.querySelector('img')
  for (const link of document.querySelectorAll('[data-zoom], [data-tour]')) {
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      const tour = link.hasAttribute('data-tour')
      video.hidden = !tour
      image.hidden = tour
      if (tour) video.src = link.href
      else {
        image.src = link.href
        image.alt = link.querySelector('img').alt
      }
      dialog.showModal()
      if (tour) video.play().catch(() => {}) // Native controls remain available.
    })
  }
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close()
  })
  dialog.addEventListener('close', () => video.pause())
}

const palettes = document.querySelector('.palettes')
if (palettes) {
  const preview = document.querySelector('.product')
  const screenshot = preview.querySelector('img')
  const description = screenshot.alt.replace(/ in Paper$/, '')
  const buttons = palettes.querySelectorAll('button')
  for (const button of buttons) {
    button.addEventListener('click', () => {
      for (const choice of buttons) choice.setAttribute('aria-pressed', String(choice === button))
      preview.href = '/assets/showcase-atlas-' + button.dataset.palette + '.png'
      preview.setAttribute('aria-label', 'Enlarge the Atlas release review in ' + button.textContent)
      screenshot.alt = description + ' in ' + button.textContent
      screenshot.src = preview.href
    })
  }
  palettes.hidden = false
}
