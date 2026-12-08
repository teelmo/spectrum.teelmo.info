// Small environment checks used to adapt the UI to iPad/iPhone and installed web apps.

export const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// True when launched from the home screen (no browser chrome), i.e. already as "full screen" as the OS allows.
export const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
