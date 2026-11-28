import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import PqcActivity from './components/crypto/PqcActivity';
import AdminPage from './pages/AdminPage';
import DevelopersPage from './pages/DevelopersPage';

const isAdminPage = window.location.pathname.replace(/\/+$/, '') === '/admin';
const isDevelopersPage = window.location.pathname.replace(/\/+$/, '') === '/developers';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    {isAdminPage ? <AdminPage /> : isDevelopersPage ? <DevelopersPage /> : <App />}
    {!isAdminPage && !isDevelopersPage && <PqcActivity />}
  </React.StrictMode>
);
