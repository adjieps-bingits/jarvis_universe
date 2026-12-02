import React, { useState } from 'react';
import { ArrowRight, Building2, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import { api, type AuthResponse } from '../api/client';
import type { AuthSessionUser } from '../../shared/types';

interface AuthScreenProps {
  onAuthenticated: (user: AuthSessionUser, token: string) => void;
  darkMode: boolean;
  onToggleDark: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated, darkMode, onToggleDark }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [industry, setIndustry] = useState('Logistics & Fleet');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await api.post<AuthResponse>('/api/auth/login', { email, password });
        onAuthenticated(res.user, res.token);
      } else {
        const res = await api.post<AuthResponse>('/api/auth/register', {
          companyName,
          industry,
          name,
          email,
          password,
        });
        onAuthenticated(res.user, res.token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoEnter = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await api.post<AuthResponse>('/api/auth/demo', {});
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to enter demo workspace.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-blue-600 text-white flex items-center justify-center font-display font-bold text-sm">
            J
          </div>
          <span className="font-display font-bold text-lg tracking-tight whitespace-nowrap">JARVIS</span>
        </div>
        <button
          type="button"
          onClick={onToggleDark}
          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
        >
          {darkMode ? 'Light Theme' : 'Dark Theme'}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left: Positioning & Demo Entry */}
          <div className="lg:col-span-6 bg-slate-900 text-white rounded-xl p-8 flex flex-col justify-between border border-slate-800">
            <div>
              <p className="text-xs font-medium text-blue-400 tracking-wide mb-3">
                Universal Adaptive AI Agent Platform
              </p>
              <h1 className="font-display text-3xl font-bold tracking-tight mb-4" style={{ textWrap: 'balance' }}>
                One Intelligence. Unlimited Possibilities.
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed mb-6">
                Build, govern, and deploy enterprise-grade AI agents across customer service, fleet operations,
                knowledge retrieval, and live API orchestration — powered by your Azure OpenAI deployments.
              </p>

              <div className="space-y-3 border-t border-slate-800 pt-6 text-sm text-slate-300">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
                  <span>Multi-tenant isolation, AES-256-GCM encrypted Azure credentials, and Risk Level 0–4 approvals</span>
                </div>
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
                  <span>Universal Knowledge Hub (PDF, XLSX, DOCX, URLs) & OpenAPI / cURL Tool Builder</span>
                </div>
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
                  <span>Real-time FinOps ledger, atomic budget enforcement, REST API, and embeddable widget</span>
                </div>
              </div>
            </div>

            <div className="mt-8 pt-6 border-t border-slate-800">
              <p className="text-xs text-slate-400 mb-3">
                Explore the pre-configured synthetic tenant (Nusantara Logistics & Fleet) with SOP knowledge, live weather tools, and evaluation suite:
              </p>
              <button
                type="button"
                disabled={loading}
                onClick={handleDemoEnter}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors disabled:opacity-50"
              >
                <span>Enter Demo Workspace</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Right: Real Sign In / Company Registration */}
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 rounded-xl p-8 border border-slate-200 dark:border-slate-800 flex flex-col justify-center">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg mb-6 w-fit">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Register Company
              </button>
            </div>

            <h2 className="font-display text-xl font-semibold mb-1">
              {mode === 'login' ? 'Sign in to your workspace' : 'Create a new isolated tenant'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
              {mode === 'login'
                ? 'Authenticate with your company account credentials.'
                : 'Provision a dedicated workspace, budget ledger, and Azure OpenAI vault.'}
            </p>

            {error && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="auth-company" className="block text-xs font-medium mb-1">
                        Company / Organization
                      </label>
                      <div className="relative">
                        <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          id="auth-company"
                          type="text"
                          required
                          value={companyName}
                          onChange={(e) => setCompanyName(e.target.value)}
                          placeholder="Acme Mobility"
                          className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="auth-industry" className="block text-xs font-medium mb-1">
                        Industry
                      </label>
                      <select
                        id="auth-industry"
                        value={industry}
                        onChange={(e) => setIndustry(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="Logistics & Fleet">Logistics & Fleet</option>
                        <option value="Customer Service">Customer Service</option>
                        <option value="E-Commerce & Retail">E-Commerce & Retail</option>
                        <option value="Financial Services">Financial Services</option>
                        <option value="IT Service Management">IT Service Management</option>
                        <option value="Enterprise Operations">Enterprise Operations</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-medium mb-1">
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        id="auth-name"
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Alex Pratama"
                        className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium mb-1">
                  Work Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@company.com"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-sm font-medium transition-colors disabled:opacity-50"
              >
                {loading ? 'Processing...' : mode === 'login' ? 'Sign In' : 'Create Tenant & Workspace'}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
};
