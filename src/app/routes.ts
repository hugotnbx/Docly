import type { Routes } from '@angular/router';
import { Home } from './pages/home/home';

export const routes: Routes = [
  { path: '', component: Home },
  { path: 'category/:category', loadComponent: () => import('./pages/category/category').then((m) => m.CategoryPage) },
  { path: 'tool/:id', loadComponent: () => import('./pages/tool/tool').then((m) => m.ToolPage) },
  { path: 'editor', loadComponent: () => import('./pages/editor/editor').then((m) => m.EditorPage) },
  { path: 'annotate', loadComponent: () => import('./pages/annotate/annotate').then((m) => m.AnnotatePage) },
  { path: 'activity', loadComponent: () => import('./pages/activity/activity').then((m) => m.ActivityPage) },
  { path: 'settings', loadComponent: () => import('./pages/settings/settings').then((m) => m.SettingsPage) },
  { path: '**', redirectTo: '' },
];
