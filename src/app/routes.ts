import { inject } from '@angular/core';
import { Router, type ActivatedRouteSnapshot, type Routes } from '@angular/router';
import { Home } from './pages/home/home';
import type { QrEditorPage } from './pages/qr-code/qr-editor';
import { hasOwnPage, toolById } from './state/tools';

const home = () => inject(Router).createUrlTree(['/']);
const qrEditor = { canDeactivate: [(page: QrEditorPage) => page.leave()], loadComponent: () => import('./pages/qr-code/qr-editor').then((m) => m.QrEditorPage) };

export const routes: Routes = [
  { path: '', component: Home },
  { path: 'category/:category', loadComponent: () => import('./pages/category/category').then((m) => m.CategoryPage) },
  { path: 'tool/:id', canActivate: [(r: ActivatedRouteSnapshot) => { const t = toolById(r.params['id']); return (!!t && !hasOwnPage(t)) || home(); }], loadComponent: () => import('./pages/tool/tool').then((m) => m.ToolPage) },
  { path: 'editor', loadComponent: () => import('./pages/editor/editor').then((m) => m.EditorPage) },
  { path: 'annotate', loadComponent: () => import('./pages/annotate/annotate').then((m) => m.AnnotatePage) },
  { path: 'sign', data: { signing: true }, loadComponent: () => import('./pages/annotate/annotate').then((m) => m.AnnotatePage) },
  { path: 'qr-code', loadComponent: () => import('./pages/qr-code/qr-list').then((m) => m.QrListPage) },
  { path: 'qr-code/new', ...qrEditor },
  { path: 'qr-code/:id', ...qrEditor },
  { path: 'remove-background', canActivate: [() => !!toolById('remove-background') || home()], loadComponent: () => import('./pages/cutout/cutout').then((m) => m.CutoutPage) },
  { path: 'edit-logo', loadComponent: () => import('./pages/logo/logo').then((m) => m.LogoPage) },
  { path: 'activity', loadComponent: () => import('./pages/activity/activity').then((m) => m.ActivityPage) },
  { path: 'settings', loadComponent: () => import('./pages/settings/settings').then((m) => m.SettingsPage) },
  { path: '**', redirectTo: '' },
];
