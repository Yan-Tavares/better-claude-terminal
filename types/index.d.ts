// The values the mod keeps in $.state.
declare module 'claude-code' {
  interface PluginState {
    'better-claude-terminal': {
      // Raised by model-status.tsx on each change that the model row or the limits band shows.
      statusTick: number
      // How model-status.tsx keeps the prompt cache warm: never, for one ping, or always.
      rewarmMode: 'off' | 'once' | 'on'
      // Whether this session shows Windows notifications.
      notificationsOn: boolean
    }
  }
}
