import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';

type Theme = 'system' | 'dark' | 'light';

const OPTIONS: { id: Theme; label: string; Icon: typeof Monitor }[] = [
  { id: 'system', label: '跟随系统', Icon: Monitor },
  { id: 'dark', label: '深色外观', Icon: Moon },
  { id: 'light', label: '浅色外观', Icon: Sun },
];

export default function ThemePicker() {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const value = localStorage.getItem('ups-theme');
      return value === 'dark' || value === 'light' ? value : 'system';
    } catch {
      return 'system';
    }
  });

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = resolved;
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) themeMeta.setAttribute('content', resolved === 'light' ? '#f2f5f7' : '#0c0f12');
      const schemeMeta = document.querySelector('meta[name="color-scheme"]');
      if (schemeMeta) schemeMeta.setAttribute('content', resolved);
      window.dispatchEvent(new Event('ups-theme-change'));
    };
    apply();
    media.addEventListener('change', apply);
    try {
      localStorage.setItem('ups-theme', theme);
    } catch {
      /* Preference storage is optional. */
    }
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  return (
    <div className="theme-picker" role="group" aria-label="外观主题">
      {OPTIONS.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className={theme === id ? 'active' : ''}
          aria-pressed={theme === id}
          aria-label={label}
          title={label}
          onClick={() => setTheme(id)}
        >
          <Icon size={14} aria-hidden="true" />
          <span className="theme-picker-text">{id === 'system' ? '自动' : id === 'dark' ? '深色' : '浅色'}</span>
        </button>
      ))}
    </div>
  );
}
