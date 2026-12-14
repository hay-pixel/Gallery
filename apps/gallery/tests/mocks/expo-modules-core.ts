export class EventEmitter {
  addListener() {
    return { remove() {} };
  }
  removeListener() {}
  removeAllListeners() {}
  emit() {}
}

export function requireNativeModule(_name: string) {
  return {};
}

export function requireOptionalNativeModule(_name: string) {
  return null;
}

export function requireNativeViewManager(_name: string) {
  return null;
}

export default {
  EventEmitter,
  requireNativeModule,
  requireOptionalNativeModule,
  requireNativeViewManager,
};
