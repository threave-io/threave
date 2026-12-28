import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppMenu } from '@/components/app-menu'

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => undefined
  Element.prototype.releasePointerCapture = () => undefined
  Element.prototype.scrollIntoView = () => undefined
})

test('groups theme and version controls in the app menu', async () => {
  const user = userEvent.setup()
  const onThemeChange = vi.fn()
  const onDensityChange = vi.fn()
  const onShowArchivedChange = vi.fn()

  render(
    <AppMenu
      themePreference="system"
      density="compact"
      onDensityChange={onDensityChange}
      onThemeChange={onThemeChange}
      showArchived={false}
      onShowArchivedChange={onShowArchivedChange}
      release={{
        currentVersion: '0.2.8',
        latestVersion: '0.3.0',
        updateAvailable: true,
        releaseURL: 'https://github.com/jgennari/gorchestra/releases/tag/v0.3.0',
        checkedAt: '2026-07-30T16:00:00Z',
        checking: false,
      }}
    />,
  )

  await user.click(screen.getByRole('button', { name: 'App menu, update available' }))

  expect(screen.getByText('Version 0.2.8')).toBeInTheDocument()
  expect(screen.getByText('v0.3.0 available')).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: /View update/ })).toHaveAttribute(
    'href',
    'https://github.com/jgennari/gorchestra/releases/tag/v0.3.0',
  )
  expect(screen.queryByText('Notifications')).not.toBeInTheDocument()

  await user.click(screen.getByRole('menuitemcheckbox', { name: 'Show archived' }))
  expect(onShowArchivedChange).toHaveBeenCalledWith(true)

  await user.click(screen.getByRole('button', { name: 'App menu, update available' }))

  await user.click(screen.getByRole('menuitemradio', { name: 'Midnight' }))
  expect(onThemeChange).toHaveBeenCalledWith('dark')
  expect(onDensityChange).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: 'App menu, update available' }))
  expect(screen.getByRole('menuitemradio', { name: 'Compact' })).toBeChecked()
  await user.click(screen.getByRole('menuitemradio', { name: 'Comfortable' }))
  expect(onDensityChange).toHaveBeenCalledWith('comfortable')
  expect(onThemeChange).toHaveBeenCalledTimes(1)

  for (const [label, value] of [['Paper', 'light'], ['Forest', 'forest'], ['System', 'system']]) {
    await user.click(screen.getByRole('button', { name: 'App menu, update available' }))
    await user.click(screen.getByRole('menuitemradio', { name: label }))
    expect(onThemeChange).toHaveBeenLastCalledWith(value)
  }
})

test('labels unstamped builds clearly', async () => {
  const user = userEvent.setup()

  render(
    <AppMenu
      themePreference="dark"
      density="comfortable"
      onDensityChange={() => undefined}
      onThemeChange={() => undefined}
      showArchived={false}
      onShowArchivedChange={() => undefined}
      release={{
        currentVersion: 'dev',
        latestVersion: null,
        updateAvailable: false,
        releaseURL: null,
        checkedAt: null,
        checking: false,
      }}
    />,
  )

  await user.click(screen.getByRole('button', { name: 'App menu' }))

  expect(screen.getByText('Development build')).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: /Release notes/ })).toBeInTheDocument()
})

test('preferences can open from an external control and close on Escape', async () => {
  const user = userEvent.setup()
  function Preferences() {
    const [open, setOpen] = useState(false)
    return <>
      <button onClick={() => setOpen(true)}>Open preferences</button>
      <AppMenu open={open} onOpenChange={setOpen} themePreference="system"
        onThemeChange={() => undefined} density="compact" onDensityChange={() => undefined}
        showArchived={false} onShowArchivedChange={() => undefined}
        release={{ currentVersion: 'dev', latestVersion: null, updateAvailable: false, releaseURL: null, checkedAt: null, checking: false }}
      />
    </>
  }
  render(<Preferences />)

  await user.tab()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('menuitemradio', { name: 'System' })).toBeChecked()
  expect(screen.getByRole('menuitemcheckbox', { name: 'Show archived' })).not.toBeChecked()
  expect(screen.getByRole('menuitem', { name: /Release notes/ })).toBeInTheDocument()

  await user.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'App menu' })).toHaveFocus()
})
