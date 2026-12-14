import { ChatCircleText, Cpu, Crown, Envelope, FileText, House, Leaf, ListBullets, Pulse, SlidersHorizontal } from '@phosphor-icons/react/ssr';
export const NAV = {
 run: [{href: '/', label: 'Overview', icon: House}, {href: '/premium', label: 'Premium', icon: Crown}, {href: '/rollouts', label: 'Rollouts', icon: SlidersHorizontal}, {href: '/feedback', label: 'Feedback', icon: ChatCircleText}, {href: '/email', label: 'Email', icon: Envelope}],
 ai: [{href: '/traces', label: 'Traces', icon: ListBullets}, {href: '/ai', label: 'AI', icon: Cpu}, {href: '/ingredients', label: 'Ingredients', icon: Leaf}, {href: '/prompts', label: 'Prompts', icon: FileText}],
 infra: [{href: '/system', label: 'System', icon: Pulse}],
};
export const ALL_NAV = [...NAV.run, ...NAV.ai, ...NAV.infra];
