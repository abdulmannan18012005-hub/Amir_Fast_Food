const _menuInvalidators: Array<() => void> = [];

export function registerAmirBotMenuInvalidator(fn: () => void): void {
  if (!_menuInvalidators.includes(fn)) {
    _menuInvalidators.push(fn);
  }
}

export function invalidateAmirBotMenuCache(): void {
  for (const fn of _menuInvalidators) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}
