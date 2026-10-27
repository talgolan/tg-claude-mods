declare module 'claude-code' {
  interface PluginState {
    rules: {
      chars: Record<string, number>
      seen: Record<string, { card: boolean; callsBeforeCard: number }>
    }
  }
}
