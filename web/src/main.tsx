import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import './index.css';
import { JoinPage } from './pages/join.tsx';
import { LoginPage } from './pages/login.tsx';
import { NewRoomPage } from './pages/new-room.tsx';
import { ReportPage } from './pages/report.tsx';
import { RoomsPage } from './pages/rooms.tsx';

// 三维部分比较大，只有打开牌桌时才下载
const LivePage = lazy(() => import('./pages/live.tsx'));

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={<div className="min-h-dvh" />}>
        <Routes>
          <Route path="/" element={<LoginPage />} />
          <Route path="/rooms" element={<RoomsPage />} />
          <Route path="/rooms/new" element={<NewRoomPage />} />
          <Route path="/rooms/:code" element={<LivePage />} />
          <Route path="/table/:code" element={<LivePage />} />
          <Route path="/join/t/:key" element={<JoinPage />} />
          <Route path="/join/:code" element={<JoinPage />} />
          <Route path="/watch/:code" element={<LivePage />} />
          <Route path="/report/:roomId" element={<ReportPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);
