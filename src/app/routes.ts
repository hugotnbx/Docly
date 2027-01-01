import { inject } from '@angular/core';
import { Router, type ActivatedRouteSnapshot, type Routes } from '@angular/router';
import { Home } from './pages/home/home';
import { toolById } from './state/tools';

export const routes: Routes = [
  { path: '', component: Home },
  { path: 'category/:category', loadComponent: () => import('./pages/category/category').then((m) => m.CategoryPage) },
  { path: 'tool/:id', canActivate: [(r: ActivatedRouteSnapshot) => !!toolById(r.params['id']) || inject(Router).createUrlTree(['/'])], loadComponent: () => import('./pages/tool/tool').then((m) => m.ToolPage) },
  { path: 'editor', loadComponent: () => import('./pages/editor/editor').then((m) => m.EditorPage) },
  { path: 'annotate', loadComponent: () => import('./pages/annotate/annotate').then((m) => m.AnnotatePage) },
  { path: 'sign', data: { signing: true }, loadComponent: () => import('./pages/annotate/annotate').then((m) => m.AnnotatePage) },
  { path: 'activity', loadComponent: () => import('./pages/activity/activity').then((m) => m.ActivityPage) },
  { path: 'settings', loadComponent: () => import('./pages/settings/settings').then((m) => m.SettingsPage) },
  { path: '**', redirectTo: '' },
];
