// The values the mod keeps in $.state.
declare module 'claude-code' {
  interface PluginState {
    'better-claude-terminal': {
      // Raised by model-status.tsx on each change the model row or the limits band shows.
      statusTick: number
      // How model-status.tsx keeps the prompt cache warm, set by the Auto-rewarm button:
      // never, for one ping, or always.
      rewarmMode: 'off' | 'once' | 'on'
      // Whether this session shows Windows notifications, set by the bell on the model row.
      notificationsOn: boolean
    }
  }
}
