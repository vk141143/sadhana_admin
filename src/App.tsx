import React, { useState } from 'react';
import { PravachanaluView } from './views/PravachanaluView';
import { SadhanaManagementView } from './views/SadhanaManagementView';
import { SadhanaXpView } from './views/SadhanaXpView';
import { SadhanaXpAdminView } from './views/SadhanaXpAdminView';
import { sections, type SadhanaSection } from './services/sadhanaManagementModel';
import { UnavailableModule } from './components/UnavailableModule';
import { AdminSessionBoundary } from './components/AdminSessionBoundary';
import { Sidebar } from './components/Sidebar';
import { TopHeader } from './components/TopHeader';
import { AudioPlayerBar } from './components/AudioPlayerBar';

import { NavigationTab, AudioTrack, UserSeeker, Album } from './types';
import {
  INITIAL_SEEKERS,
  INITIAL_ALBUMS,
  INITIAL_AUDIO_TRACKS,
} from './data/mockData';

import { DashboardView } from './views/DashboardView';
import { UserManagementView } from './views/UserManagementView';
import { AudioLibraryView } from './views/AudioLibraryView';
import { SubscriptionsView } from './views/SubscriptionsView';
import { LibraryView } from './views/LibraryView';
import { ContentView } from './views/ContentView';
import { AlbumsView } from './views/AlbumsView';
import { ScripturesView } from './views/ScripturesView';
import { FestivalsView } from './views/FestivalsView';
import { AnalyticsView } from './views/AnalyticsView';
import { ReportsView, SupportView, SettingsView } from './views/OtherViews';
import { AuthView } from './views/AuthView';
import { supabase } from './services/supabaseClient';

import { DailyContentView } from './views/DailyContentView';
import { BannerImagesView } from './views/BannerImagesView';
import { NotificationsView } from './views/NotificationsView';
import { MobileNotificationsView } from './views/MobileNotificationsView';
import { EmotionsView } from './views/cms/EmotionsView';
import { HealingContentView } from './views/cms/HealingContentView';
import { UserJourneysView } from './views/cms/UserJourneysView';
import { SadhanaPracticesView } from './views/cms/SadhanaPracticesView';
import { AchievementsView } from './views/cms/AchievementsView';
import { BadgesView } from './views/cms/BadgesView';
import { StreakSystemView } from './views/cms/StreakSystemView';
import { DailyChallengesView } from './views/cms/DailyChallengesView';
import { GuidedSessionsView } from './views/cms/GuidedSessionsView';
import { MeditationAlbumsView } from './views/MeditationAlbumsView';
import { MeditationTracksView } from './views/MeditationTracksView';
import { MeditationBellSoundsView } from './views/MeditationBellSoundsView';
import { RecommendationsView } from './views/cms/RecommendationsView';
import { SpiritualInsightsView } from './views/cms/SpiritualInsightsView';
import { ChantManagementView, type ChantManagementSection } from './views/ChantManagementView';

export const App: React.FC = () => {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentTab, setCurrentTab] = useState<NavigationTab>(() => window.location.hash.startsWith('#pravachanalu') ? 'pravachanalu' : 'dashboard');
  React.useEffect(() => {
    const change = () => {
      if (window.location.hash.startsWith('#pravachanalu')) setCurrentTab('pravachanalu');
      else setCurrentTab((window.history.state?.adminTab as NavigationTab) || 'dashboard');
    };
    window.addEventListener('popstate', change);
    window.addEventListener('hashchange', change);
    return () => { window.removeEventListener('popstate', change); window.removeEventListener('hashchange', change); };
  }, []);
  const [searchQuery, setSearchQuery] = useState('');
  const [isOpenMobileSidebar, setIsOpenMobileSidebar] = useState(false);

  // Global State
  const [seekers, setSeekers] = useState<UserSeeker[]>(INITIAL_SEEKERS);
  const [albums, setAlbums] = useState<Album[]>(INITIAL_ALBUMS);
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>(INITIAL_AUDIO_TRACKS);

  // Audio Player State
  const [currentTrack, setCurrentTrack] = useState<AudioTrack | null>(
    INITIAL_AUDIO_TRACKS[0] || null
  );
  const [isPlaying, setIsPlaying] = useState(false);

  if (!isAuthenticated) {
    return <AuthView onLoginSuccess={() => setIsAuthenticated(true)} />;  // AuthView handles Supabase auth internally
  }

  // Handlers
  const handlePlayTrack = (track: AudioTrack) => {
    if (currentTrack?.id === track.id) {
      setIsPlaying(!isPlaying);
    } else {
      setCurrentTrack(track);
      setIsPlaying(true);
    }
  };

  const handleTogglePlay = () => {
    setIsPlaying(!isPlaying);
  };

  const handleNextTrack = () => {
    if (!currentTrack) return;
    const currentIndex = audioTracks.findIndex((t) => t.id === currentTrack.id);
    const nextIndex = (currentIndex + 1) % audioTracks.length;
    setCurrentTrack(audioTracks[nextIndex]);
    setIsPlaying(true);
  };

  const handlePrevTrack = () => {
    if (!currentTrack) return;
    const currentIndex = audioTracks.findIndex((t) => t.id === currentTrack.id);
    const prevIndex = (currentIndex - 1 + audioTracks.length) % audioTracks.length;
    setCurrentTrack(audioTracks[prevIndex]);
    setIsPlaying(true);
  };

  // User Actions
  const handleAddUser = (newUserData: Partial<UserSeeker>) => {
    const newUser: UserSeeker = {
      id: `usr-${Date.now()}`,
      name: newUserData.name || 'Anonymous Seeker',
      email: newUserData.email || 'seeker@dharma.com',
      avatarUrl:
        newUserData.avatarUrl ||
        'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=250',
      country: newUserData.country || 'India',
      countryCode: newUserData.countryCode || 'IN',
      flag: newUserData.flag || '🇮🇳',
      joinedDate: 'Today',
      subscription: newUserData.subscription || 'Dharma Elite',
      status: newUserData.status || 'Active',
    };
    setSeekers([newUser, ...seekers]);
  };

  const handleUpdateUser = (id: string, updatedFields: Partial<UserSeeker>) => {
    setSeekers((prev) =>
      prev.map((u) => (u.id === id ? { ...u, ...updatedFields } : u))
    );
  };

  const handleDeleteUsers = (ids: string[]) => {
    setSeekers((prev) => prev.filter((u) => !ids.includes(u.id)));
  };

  // Audio / Album Actions
  const handleToggleTrackPremium = (trackId: string, currentVal: boolean) => {
    setAudioTracks((prev) =>
      prev.map((t) => (t.id === trackId ? { ...t, isPremium: !currentVal } : t))
    );
  };

  const handleAddAudioTrack = (newTrackData: Partial<AudioTrack>) => {
    const newTrack: AudioTrack = {
      id: `trk-${Date.now()}`,
      trackNumber: String(audioTracks.length + 1).padStart(2, '0'),
      title: newTrackData.title || 'Untitled Stotram',
      artist: newTrackData.artist || 'Unknown Chanter',
      albumId: newTrackData.albumId || 'alb-1',
      category: newTrackData.category || 'Chant',
      language: newTrackData.language || 'Sanskrit',
      duration: newTrackData.duration || '07:30',
      durationSeconds: newTrackData.durationSeconds || 450,
      isPremium: newTrackData.isPremium ?? true,
      status: newTrackData.status || 'Active',
      coverUrl: newTrackData.coverUrl || INITIAL_ALBUMS[0].coverUrl,
    };
    setAudioTracks([newTrack, ...audioTracks]);
    handlePlayTrack(newTrack);
  };

  const handleCreateAlbum = (newAlbumData: Partial<Album>) => {
    const newAlbum: Album = {
      id: `alb-${Date.now()}`,
      title: newAlbumData.title || 'Sacred Chant Collection',
      artist: newAlbumData.artist || 'Vedic Chanting Group',
      description: newAlbumData.description || 'Collection of sacred sound frequencies.',
      releaseYear: 2026,
      coverUrl:
        newAlbumData.coverUrl ||
        'https://lh3.googleusercontent.com/aida-public/AB6AXuCaQYZkd6b0uA0xMqmiHFm6FREXQtBtj1Ri3fGVrr_74BczZpMUkqDNEAXpHrAlxR4bDc68KnqEvQLR2ngJQhI7-2Abhzt_38glWa8i1F-a2yx14c8Lg3WnAIq33qDVRkEGPe9HbHPoYPf9D7Nnfq65olSRkiXTCr-zLP_hEp4FBL-s5X7enXj5j3cBO2q6DWLqk6XurDE6b0966qtRKpzopHCylT_-Q6YUuzRlZnvxfRXHVN6_Dbw0SA',
      tag: newAlbumData.tag || 'New',
      trackCount: 0,
      totalDuration: '0h 0m',
      status: newAlbumData.status || 'Premium',
    };
    setAlbums([newAlbum, ...albums]);
  };

  // Render View Routing
  const renderCurrentView = () => {
    const sadhanaSection = currentTab.replace('sadhana-management-', '') as SadhanaSection;
    if (currentTab === 'sadhana-management-xp') return <SadhanaXpAdminView />;
    if (currentTab.startsWith('sadhana-management-') && sections.includes(sadhanaSection)) {
      return <React.Fragment key={sadhanaSection}><SadhanaXpAdminView section={sadhanaSection} /><details className="m-8"><summary className="cursor-pointer text-[#f2ca50]">Legacy source audit and practice catalogue (unverified)</summary><SadhanaManagementView section={sadhanaSection} openPractices={() => setCurrentTab('sadhana-practices')} /></details></React.Fragment>;
    }
    if (currentTab.startsWith('chanting-management-')) {
      const chantingSection = currentTab.replace('chanting-management-', '') as ChantManagementSection;
      if (chantingSection === 'slokas') return <ContentView />;
      if (['overview', 'categories', 'stotras', 'mantras', 'media'].includes(chantingSection)) {
        return <ChantManagementView section={chantingSection} />;
      }
    }
    const pending: Partial<Record<NavigationTab, string>> = {
      library: 'User Library',

      'user-journeys': 'User Journeys',
      achievements: 'Achievements', badges: 'Badges', 'streak-system': 'Streak System',
      'daily-challenges': 'Daily Challenges', 'guided-sessions': 'Guided Sessions',
      'recommendation-engine': 'Recommendation Engine',
      'spiritual-insights': 'Spiritual Insights',
    };
    if (pending[currentTab]) return <UnavailableModule title={pending[currentTab]!} reason={currentTab === 'library'
      ? 'Customer library access requires a verified customer identity mapping and authorized progress queries. Scripture editing remains available under Scriptures.'
      : 'The existing screen uses demonstration data or in-memory storage. Persistent domain APIs, authorization and verified data must be integrated before enabling it.'} />;
    switch (currentTab) {
      case 'pravachanalu':
        return <PravachanaluView />;
      case 'dashboard':
        return <DashboardView />;
      case 'library':
        return <LibraryView />;
      case 'users':
        return <UserManagementView />;
      case 'audio':
        return <AudioLibraryView />;
      case 'subscriptions':
        return <SubscriptionsView />;
      case 'content':
        return <ContentView />;

      // 12 NEW CMS MODULE VIEWS
      case 'daily-content':
        return <DailyContentView />;
      case 'banners':
        return <BannerImagesView />;
      case 'notifications':
        return <NotificationsView />;
      case 'mobile-notifications':
        return <MobileNotificationsView />;
      case 'emotions':
        return <EmotionsView />;
      case 'healing-content':
        return <HealingContentView />;
      case 'user-journeys':
        return <UserJourneysView />;
      case 'sadhana-practices':
        return <SadhanaPracticesView />;
      case 'achievements':
        return <AchievementsView />;
      case 'streak-system':
        return <StreakSystemView />;
      case 'daily-challenges':
        return <DailyChallengesView />;
      case 'badges':
        return <BadgesView />;
      case 'guided-sessions':
        return <GuidedSessionsView />;
      case 'meditation-library':
      case 'meditation-albums':
        return <MeditationAlbumsView />;
      case 'meditation-tracks':
        return <MeditationTracksView />;
      case 'meditation-bells':
        return <MeditationBellSoundsView />;
      case 'recommendation-engine':
        return <RecommendationsView />;
      case 'spiritual-insights':
        return <SpiritualInsightsView />;

      case 'albums':
        return <AlbumsView />;
      case 'scriptures':
        return <ScripturesView />;
      case 'festivals':
        return <FestivalsView />;
      case 'analytics':
        return <AnalyticsView />;
      case 'reports':
        return <ReportsView />;
      case 'support':
        return <SupportView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <DashboardView />;
    }
  };

  const handleLogout = () => {
    void supabase.auth.signOut();
    setIsAuthenticated(false);
  };

  return (
    <AdminSessionBoundary onExpired={handleLogout}>
    <div className="min-h-screen bg-[#0b1220] text-[#dce2f6] font-sans antialiased selection:bg-[#f2ca50] selection:text-[#3c2f00]">
      {/* Sidebar Navigation */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={(tab) => {
          window.history.replaceState({ ...window.history.state, adminTab: currentTab }, '');
          window.history.pushState({ adminTab: tab }, '', tab === 'pravachanalu' ? '#pravachanalu/discourses' : window.location.pathname + window.location.search);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
          setCurrentTab(tab);
        }}
        isOpenMobile={isOpenMobileSidebar}
        onCloseMobile={() => setIsOpenMobileSidebar(false)}
        onLogout={handleLogout}
      />

      {/* Header Topbar */}
      <TopHeader
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onOpenMobileSidebar={() => setIsOpenMobileSidebar(true)}
        onLogout={handleLogout}
      />

      {/* Main Content Area */}
      <main className="md:ml-[280px] min-h-[calc(100vh-4rem)]">
        {renderCurrentView()}
      </main>
    </div>
    </AdminSessionBoundary>
  );
};

export default App;
