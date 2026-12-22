import type { ElixirApi } from '@shared/ipc'

declare global {
  interface Window {
    elixir: ElixirApi
  }
}

export {}
