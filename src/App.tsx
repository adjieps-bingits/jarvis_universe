import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  BookOpen,
  Code2,
  Cpu,
  DollarSign,
  FlaskConical,
  Globe,
  Headphones,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Shield,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { api, type AuthResponse } from './client/api/client';
import { AuthScreen } from './client/components/AuthScreen';
import { ChatPlayground } from './client/components/ChatPlayground';
import { ProviderCenter } from './client/components/ProviderCenter';
import { AgentStudio } from './client/components/AgentStudio';
import { KnowledgeHub } from './client/components/KnowledgeHub';
import { ToolBuilder } from './client/components/ToolBuilder';
import { FinOpsAndMonitoring } from './client/components/FinOpsAndMonitoring';
import { EvaluationCenter, HumanSupportConsole } from './client/components/EvalAndSupportViews';
import {
  ApiDeveloperView,
  ChannelsWidgetView,
  GovernanceAdminView,
  OverviewDashboard,
} from './client/components/PlatformAdminViews';
import type { AuthSessionUser } from './shared/types';

type NavView =
  | 'overview'
  | 'playground'
  | 'agents'
  | 'knowledge'
  | 'tools'
  | 'providers'
  | 'monitoring'
  | 'finops'
  | 'support'
  | 'evaluations'
  | 'channels'
  | 'api'
  | 'governance';

interface WorkspaceOption {
  workspaceId: string;
  workspaceName: string;
  environment: string;
  tenantId: string;
  tenantName: string;
  isDemo: number;
}

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ id: NavView; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    title: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'playground', label: 'AI Playground', icon: MessageSquare },
    ],
  },
  {
    title: 'Build & Grounding',
    items: [
      { id: 'agents', label: 'Agent Studio', icon: Bot },
      { id: 'knowledge', label: 'Knowledge Hub', icon: BookOpen },
      { id: 'tools', label: 'API & Tool Builder', icon: Wrench },
      { id: 'providers', label: 'AI Providers', icon: Cpu },
    ],
  },
  {
    title: 'Operate & FinOps',
    items: [
      { id: 'monitoring', label: 'Monitoring & Traces', icon: Activity },
      { id: 'finops', label: 'Usage & FinOps', icon: DollarSign },
      { id: 'support', label: 'Human Support', icon: Headphones },
      { id: 'evaluations', label: 'Evaluations & Eval', icon: FlaskConical },
    ],
  },
  {
    title: 'Integrate & Govern',
    items: [
      { id: 'channels', label: 'Channels & Widget', icon: Globe },
      { id: 'api', label: 'API & OpenAPI', icon: Code2 },
      { id: 'governance', label: 'Governance & RBAC', icon: Shield },
    ],
  },
];

export default function App() {
  const [user, setUser] = useState<AuthSessionUser | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [activeView, setActiveView] = useState<NavView>('playground');
  const [darkMode, setDarkMode] = useState<boolean>(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const refreshWorkspaces = async () => {
    try {
      const me = await api.get<{ user: AuthSessionUser; workspaces: WorkspaceOption[] }>('/api/auth/me');
      if (me.user) setUser(me.user);
      if (me.workspaces) setWorkspaces(me.workspaces);
    } catch {
      // ignore
    }
  };

  const handleAuthenticated = (sessionUser: AuthSessionUser, token: string) => {
    api.setToken(token);
    setUser(sessionUser);
    setActiveView('playground');
    void refreshWorkspaces();
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && !user) {
      void (async () => {
        try {
          const res = await api.post<AuthResponse>('/api/auth/demo', {});
          handleAuthenticated(res.user, res.token);
        } catch {
          // stay on AuthScreen
        }
      })();
    }
  }, []);

  const handleSwitchWorkspace = async (workspaceId: string) => {
    try {
      const res = await api.post<AuthResponse>('/api/auth/switch-workspace', { workspaceId });
      api.setToken(res.token);
      setUser(res.user);
      void refreshWorkspaces();
    } catch {
      // ignore
    }
  };

  const handleLogout = () => {
    api.setToken(null);
    setUser(null);
    setWorkspaces([]);
  };

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={handleAuthenticated}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
      />
    );
  }

  const navigate = (nav: string) => {
    setActiveView(nav as NavView);
    setMobileMenuOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-sm shrink-0">
            J
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 dark:text-white tracking-tight truncate">
              JARVIS V2.0
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {user.tenantName}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-slate-500 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {workspaces.length > 0 && (
        <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Workspace Context
          </label>
          <select
            value={user.workspaceId}
            onChange={(e) => void handleSwitchWorkspace(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200"
          >
            {workspaces.map((ws) => (
              <option key={ws.workspaceId} value={ws.workspaceId}>
                {ws.tenantName} — {ws.workspaceName}
              </option>
            ))}
          </select>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {NAV_GROUPS.map((grp) => (
          <div key={grp.title}>
            <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              {grp.title}
            </div>
            <div className="space-y-0.5">
              {grp.items.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <div className="px-2 py-1 text-xs">
          <div className="font-medium text-slate-900 dark:text-white truncate">{user.name}</div>
          <div className="text-[11px] font-mono text-slate-500 truncate">
            {user.tenantRole}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {darkMode ? 'Light' : 'Dark'}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 cursor-pointer"
            title="Sign Out"
          >
            <LogOut className="w-3.5 h-3.5" />
            Exit
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-full">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{renderSidebarContent()}</div>
          <div
            className="flex-1 bg-black/50"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="lg:hidden h-12 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="p-1.5 text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-sm font-bold">JARVIS V2.0</span>
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="p-1.5 text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </header>

        <main className="flex-1 overflow-y-auto bg-slate-50/50 dark:bg-slate-950">
          {activeView === 'overview' && (
            <OverviewDashboard user={user} onNavigate={navigate} />
          )}
          {activeView === 'playground' && <ChatPlayground />}
          {activeView === 'agents' && <AgentStudio onNavigate={navigate} />}
          {activeView === 'knowledge' && <KnowledgeHub />}
          {activeView === 'tools' && <ToolBuilder />}
          {activeView === 'providers' && <ProviderCenter />}
          {activeView === 'monitoring' && (
            <FinOpsAndMonitoring initialTab="monitoring" />
          )}
          {activeView === 'finops' && (
            <FinOpsAndMonitoring initialTab="finops" />
          )}
          {activeView === 'support' && <HumanSupportConsole />}
          {activeView === 'evaluations' && <EvaluationCenter />}
          {activeView === 'channels' && <ChannelsWidgetView />}
          {activeView === 'api' && <ApiDeveloperView />}
          {activeView === 'governance' && <GovernanceAdminView user={user} />}
        </main>
      </div>
    </div>
  );
}
