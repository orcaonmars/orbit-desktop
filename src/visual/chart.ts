import Chart from 'chart.js/auto';

const night = matchMedia('(prefers-color-scheme: dark)').matches;
Chart.defaults.color = night ? '#ECEEF0' : '#15181B';
Chart.defaults.borderColor = night ? '#33383E' : '#DDE0E3';
Chart.defaults.font.family = '"Segoe UI", system-ui, sans-serif';
Object.assign(globalThis, { Chart });
