import { useEffect } from 'react';
import { useNav } from './nav';
import { useApp } from '../store';
import { SvgDefs, Toasts } from './kit';
import { Home } from './screens/Home';
import { NewGame } from './screens/NewGame';
import { GameScreen } from './screens/GameScreen';
import { Library } from './screens/Library';
import { keepAwake } from './feedback';

export function App() {
  const route = useNav((s) => s.route);
  const currentId = useApp((s) => s.currentId);
  const keep = useApp((s) => s.settings.keepAwake);
  const big = useApp((s) => s.settings.bigTokens);

  useEffect(() => {
    void keepAwake(route === 'game' && keep);
  }, [route, keep]);

  // Capacitor (Android) hardware back button → browser history.
  useEffect(() => {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (!cap?.isNativePlatform?.()) return;
    let remove: (() => void) | undefined;
    import('@capacitor/app').then(({ App: CapApp }) => {
      CapApp.addListener('backButton', () => {
        const { route: r, overlays } = useNav.getState();
        if (r === 'home' && !overlays.length) void CapApp.minimizeApp();
        else history.back();
      }).then((h) => (remove = () => h.remove()));
    });
    return () => remove?.();
  }, []);

  return (
    <div className={`app ${big ? 'big' : ''}`}>
      <SvgDefs />
      {route === 'home' && <Home />}
      {route === 'new' && <NewGame />}
      {route === 'game' && currentId && <GameScreen />}
      {route === 'game' && !currentId && <Home />}
      {route === 'library' && <Library />}
      <Toasts />
    </div>
  );
}
