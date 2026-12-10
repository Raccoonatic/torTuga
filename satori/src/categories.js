/* ************************************************************************** */
/*                                                                            */
/*                                                   ▒▓              ▓▒       */
/*   categories.js                                  ▒▒ ▓▓▓        ▓▓▓ ▒▒      */
/*                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      */
/*   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       */
/*                                                   ███████░░░░███████       */
/*   Created: 2026/12/08 21:45:34 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      */
/*   Updated: 2026/12/08 23:43:27 by Mapache            ▒ ░██  ██░ ▒          */
/*                                                         ██████             */
/*                                                                            */
/* ************************************************************************** */

export const CATEGORY_THEMES = {
  nacionais: {
    label: 'NACIONAIS',
    color: '#FF8800',
    glitchA: '#00FF8C',
    glitchB: '#C433FF',
  },
  politica: {
    label: 'POLÍTICA',
    color: '#FF004C',
    glitchA: '#00FF8C',
    glitchB: '#00E5FF',
  },
  internacionais: {
    label: 'INTERNACIONAIS',
    color: '#00E5FF',
    glitchA: '#00FF8C',
    glitchB: '#FF004C',
  },
  gente: {
    label: 'GENTE',
    color: '#C433FF',
    glitchA: '#00FF8C',
    glitchB: '#FFE600',
  },
  desporto: {
    label: 'DESPORTO',
    color: '#1A85FF',
    glitchA: '#00FF8C',
    glitchB: '#FF8800',
  },
  espetaculo: {
    label: 'ESPETÁCULO',
    color: '#FFE600',
    glitchA: '#FF004C',
    glitchB: '#00E5FF',
  },
};

export function resolveCategoryTheme(input = 'politica') {
  const normalized = String(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

  return CATEGORY_THEMES[normalized] || CATEGORY_THEMES.politica;
}
