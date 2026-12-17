import { SettingsEmptyState, SettingsPanel } from './settings-ui'
import TelegramSettings from './telegram-settings'
import TwilioSettings from './twilio-settings'

export default function ChannelsSettings({ sessionID }: { sessionID?: string }) {
  return <div className="h-full min-h-0 overflow-y-auto">
    <SettingsPanel>
      {sessionID ? <>
        <TelegramSettings key={`telegram/${sessionID}`} sessionID={sessionID} />
        <TwilioSettings key={`twilio/${sessionID}`} sessionID={sessionID} />
      </> : <SettingsEmptyState>Open a session to manage its channels.</SettingsEmptyState>}
    </SettingsPanel>
  </div>
}
