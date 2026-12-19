module.exports={content:['./index.html','./*.tsx','./components/*.tsx'],theme: {
          extend: {
            fontFamily: {
              sans: ['Space Grotesk', 'sans-serif'],
              mono: ['JetBrains Mono', 'monospace'],
            },
            colors: {
              fps: {
                bg: '#0f172a', // Slate 900
                glass: 'rgba(15, 23, 42, 0.85)',
                glassLight: 'rgba(30, 41, 59, 0.7)',
                gold: '#fbbf24', // Amber 400 (Destiny Objective Color)
                text: '#f8fafc',
                accent: '#38bdf8', // Sky 400
                danger: '#ef4444',
              },
              sector: {
                reasoning: '#0ea5e9', // Sky
                tools: '#eab308',     // Yellow
                context: '#a855f7',   // Purple
                feedback: '#f97316',  // Orange
                deployment: '#ef4444',// Red
              }
            },
            backgroundImage: {
              'tactical-grid': `linear-gradient(to right, #1e293b 1px, transparent 1px), linear-gradient(to bottom, #1e293b 1px, transparent 1px)`,
            },
            animation: {
              'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
            }
          }
        }
      }
