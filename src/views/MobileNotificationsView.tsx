import React, { useEffect, useRef, useState } from 'react';
import { listAdminUserRecipients, type AdminUserRecipient } from '../services/adminUsers';
import {
  listMobileNotificationHistory,
  sendMobileNotification,
  sendTestMobileNotification,
  type MobileNotificationHistory,
  type MobileNotificationPayload,
  type MobileNotificationSendResult,
} from '../services/adminMobileNotifications';

const destinations = [
  { value: 'home', label: 'Home' },
  { value: 'library', label: 'Bhagavad Gita' },
  { value: 'music', label: 'Sacred Music' },
  { value: 'festivals', label: 'Festivals' },
  { value: 'sadhana', label: 'Sadhana' },
  { value: 'explore', label: 'Emotions & Healing' },
] as const;

const inputClass = 'w-full rounded-xl border border-white/10 bg-[#0c1321] px-3.5 py-3 text-sm text-[#dce2f6] placeholder:text-[#d0c5af]/35 outline-none focus:border-[#f2ca50]/60 focus:ring-1 focus:ring-[#f2ca50]/30';
const labelClass = 'mb-2 block text-[11px] font-semibold uppercase tracking-[0.12em] text-[#d0c5af]/75';

function statusLabel(status: MobileNotificationHistory['status']): string {
  if (status === 'accepted') return 'Accepted by FCM';
  if (status === 'partial') return 'Partially accepted';
  if (status === 'failed') return 'Failed';
  return 'Sending';
}

export const MobileNotificationsView: React.FC = () => {
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [destination, setDestination] = useState('');
  const [audience, setAudience] = useState<'all' | 'selected'>('all');
  const [users, setUsers] = useState<AdminUserRecipient[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [history, setHistory] = useState<MobileNotificationHistory[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [sending, setSending] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [previewImageFailed, setPreviewImageFailed] = useState(false);
  const sendingRef = useRef(false);
  const idempotencyKey = useRef(crypto.randomUUID());

  const refreshHistory = async () => {
    setLoadingHistory(true);
    try {
      setHistory(await listMobileNotificationHistory());
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'Notification history could not be loaded.', error: true });
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => { void refreshHistory(); }, []);

  useEffect(() => {
    if (audience !== 'selected' || users.length) return;
    let active = true;
    setLoadingUsers(true);
    void listAdminUserRecipients().then(result => {
      if (active) setUsers(result);
    }).catch(error => {
      if (active) setFeedback({ text: error instanceof Error ? error.message : 'Users could not be loaded.', error: true });
    }).finally(() => {
      if (active) setLoadingUsers(false);
    });
    return () => { active = false; };
  }, [audience, users.length]);

  useEffect(() => { setPreviewImageFailed(false); }, [imageUrl]);

  const selectedUsers = users.filter(user => selectedIds.includes(user.id));
  const filteredUsers = users.filter(user =>
    `${user.full_name} ${user.email} ${user.mobile ?? ''}`.toLowerCase().includes(search.toLowerCase()),
  );
  const selectedCount = selectedIds.length;

  const reset = () => {
    setTitle('');
    setMessage('');
    setImageUrl('');
    setDestination('');
    setAudience('all');
    setSelectedIds([]);
    setSearch('');
    setFeedback(null);
    idempotencyKey.current = crypto.randomUUID();
  };

  const send = async (testOnly: boolean) => {
    if (sendingRef.current) return;
    if (!title.trim() || !message.trim()) {
      setFeedback({ text: 'Enter a notification title and message first.', error: true });
      return;
    }
    if (audience === 'selected' && !selectedCount) {
      setFeedback({ text: 'Select at least one recipient.', error: true });
      return;
    }
    if (testOnly && (audience !== 'selected' || selectedCount !== 1)) {
      setFeedback({ text: 'Choose exactly one user to receive a test notification.', error: true });
      return;
    }
    const payload: MobileNotificationPayload = {
      title: title.trim(),
      body: message.trim(),
      imageUrl: imageUrl.trim() || null,
      destination: destination || null,
      audience,
      userIds: audience === 'selected' ? selectedIds : [],
      ...(!testOnly ? { idempotencyKey: idempotencyKey.current } : {}),
    };

    sendingRef.current = true;
    setSending(true);
    setFeedback(null);
    try {
      const result: MobileNotificationSendResult = testOnly
        ? await sendTestMobileNotification(payload)
        : await sendMobileNotification(payload);
      setFeedback({
        text: `${testOnly ? 'Test' : 'Notification'}: ${result.acceptedCount} device(s) accepted by FCM; ${result.failureCount} failed. Delivery to devices is not confirmed.`,
        error: result.failureCount > 0,
      });
      if (!testOnly) {
        idempotencyKey.current = crypto.randomUUID();
        await refreshHistory();
      }
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'The notification could not be sent.', error: true });
    } finally {
      sendingRef.current = false;
      setSending(false);
      setConfirmAll(false);
    }
  };

  const toggleUser = (id: string) => {
    setSelectedIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  };

  return (
    <div className="relative space-y-7 p-4 pb-28 md:p-10">
      {feedback && (
        <div role={feedback.error ? 'alert' : 'status'} className={`fixed right-5 top-5 z-[200] max-w-lg rounded-xl border px-4 py-3 text-sm shadow-2xl ${
          feedback.error ? 'border-rose-500/30 bg-[#25151d] text-rose-200' : 'border-emerald-500/30 bg-[#10231e] text-emerald-200'
        }`}>
          <div className="flex items-start gap-3">
            <p className="flex-1">{feedback.text}</p>
            <button type="button" aria-label="Dismiss message" onClick={() => setFeedback(null)} className="text-current/70 hover:text-current">×</button>
          </div>
        </div>
      )}

      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#f2ca50]/70">Engagement</p>
        <h2 className="mt-2 font-serif-headline text-3xl tracking-tight text-[#dce2f6] md:text-5xl">Mobile Notifications</h2>
        <p className="mt-2 max-w-3xl text-sm text-[#d0c5af]/65">Send secure Android push notifications through Firebase Cloud Messaging.</p>
      </header>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(320px,.7fr)]">
        <section className="glass-card space-y-6 rounded-2xl p-5 md:p-7">
          <div className="flex items-center gap-3">
            <span className="material-symbols-outlined text-[#f2ca50]">edit_notifications</span>
            <h3 className="font-serif-headline text-xl font-bold text-[#dce2f6]">Compose notification</h3>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <label className="md:col-span-2">
              <span className={labelClass}>Title</span>
              <input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} placeholder="A new message for your community" className={inputClass} />
            </label>
            <label className="md:col-span-2">
              <span className={labelClass}>Message</span>
              <textarea value={message} onChange={event => setMessage(event.target.value)} maxLength={2000} rows={4} placeholder="Write the notification message..." className={`${inputClass} resize-y`} />
              <span className="mt-1 block text-right text-[10px] text-[#d0c5af]/40">{message.length} / 2000</span>
            </label>
            <label>
              <span className={labelClass}>Image URL <span className="normal-case tracking-normal text-[#d0c5af]/40">optional, HTTPS</span></span>
              <input type="url" value={imageUrl} onChange={event => setImageUrl(event.target.value)} placeholder="https://..." className={inputClass} />
            </label>
            <label>
              <span className={labelClass}>Tap destination</span>
              <select value={destination} onChange={event => setDestination(event.target.value)} className={inputClass}>
                <option value="">No destination</option>
                {destinations.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          </div>

          <div>
            <span className={labelClass}>Audience</span>
            <div className="grid grid-cols-2 gap-2">
              {(['all', 'selected'] as const).map(value => (
                <button key={value} type="button" onClick={() => setAudience(value)} aria-pressed={audience === value}
                  className={`rounded-xl border px-4 py-3 text-sm font-semibold transition-colors ${
                    audience === value ? 'border-[#f2ca50]/60 bg-[#f2ca50]/10 text-[#f2ca50]' : 'border-white/10 bg-[#0c1321] text-[#d0c5af]/65 hover:border-white/20'
                  }`}>
                  <span className="material-symbols-outlined mr-2 align-middle text-base">{value === 'all' ? 'groups' : 'person_search'}</span>
                  {value === 'all' ? 'All users' : 'Selected users'}
                </button>
              ))}
            </div>
          </div>

          {audience === 'selected' && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-[#0c1321]/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={labelClass}>Recipients ({selectedCount} selected)</span>
                <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, email or mobile" className="max-w-xs rounded-lg border border-white/10 bg-[#0c1321] px-3 py-2 text-xs text-[#dce2f6] outline-none focus:border-[#f2ca50]/50" />
              </div>
              {selectedUsers.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selectedUsers.map(user => (
                    <button key={user.id} type="button" onClick={() => toggleUser(user.id)} className="rounded-full border border-[#f2ca50]/25 bg-[#f2ca50]/10 px-3 py-1 text-xs text-[#f2ca50]">
                      {user.full_name || user.email} <span aria-hidden="true">×</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="max-h-56 divide-y divide-white/5 overflow-y-auto rounded-lg border border-white/10">
                {loadingUsers ? <p className="p-5 text-center text-xs text-[#d0c5af]/50">Loading users...</p>
                  : filteredUsers.length === 0 ? <p className="p-5 text-center text-xs text-[#d0c5af]/50">No users match this search.</p>
                    : filteredUsers.map(user => (
                      <label key={user.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-white/[0.03]">
                        <input type="checkbox" checked={selectedIds.includes(user.id)} onChange={() => toggleUser(user.id)} className="accent-[#f2ca50]" />
                        {user.avatar_url
                          ? <img src={user.avatar_url} alt="" className="h-8 w-8 rounded-full object-cover" />
                          : <span className="material-symbols-outlined grid h-8 w-8 place-items-center rounded-full bg-white/5 text-[#f2ca50]">person</span>}
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-[#dce2f6]">{user.full_name || 'Unnamed user'}</span>
                          <span className="block truncate text-[10px] text-[#d0c5af]/50">{user.email}</span>
                        </span>
                      </label>
                    ))}
              </div>
              <p className="text-[10px] text-[#d0c5af]/45">A test send is available when exactly one user is selected.</p>
            </div>
          )}

          <div className="flex flex-wrap gap-3 border-t border-white/10 pt-5">
            <button type="button" disabled={sending || audience !== 'selected' || selectedCount !== 1} onClick={() => void send(true)}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#f2ca50]/35 px-4 py-3 text-sm font-semibold text-[#f2ca50] transition hover:bg-[#f2ca50]/10 disabled:cursor-not-allowed disabled:opacity-40">
              <span className="material-symbols-outlined text-base">send_to_mobile</span>Send test
            </button>
            <button type="button" disabled={sending} onClick={() => audience === 'all' ? setConfirmAll(true) : void send(false)}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#f2ca50] px-4 py-3 text-sm font-bold text-[#3c2f00] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50">
              <span className="material-symbols-outlined text-base">{sending ? 'progress_activity' : 'send'}</span>
              {sending ? 'Sending...' : 'Send notification'}
            </button>
            <button type="button" disabled={sending} onClick={reset} className="rounded-xl border border-white/10 px-4 py-3 text-sm font-semibold text-[#d0c5af]/65 hover:bg-white/5 disabled:opacity-40">Cancel / reset</button>
          </div>
        </section>

        <aside className="space-y-6">
          <section className="glass-card rounded-2xl p-5 md:p-6">
            <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-[#f2ca50]">
              <span className="material-symbols-outlined text-base">smartphone</span>Android preview
            </h3>
            <div className="mx-auto max-w-sm rounded-[28px] border border-white/10 bg-[#05080e] p-3 shadow-2xl">
              <div className="rounded-[20px] bg-gradient-to-b from-[#26303e] to-[#131923] p-4">
                <div className="mb-3 flex items-center gap-2 text-[10px] text-white/55"><span className="h-2 w-2 rounded-full bg-[#f2ca50]" />NOW · Harived</div>
                <div className="flex gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-white">{title.trim() || 'Notification title'}</p>
                    <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-white/80">{message.trim() || 'Your notification message will appear here.'}</p>
                  </div>
                  {imageUrl && !previewImageFailed && (
                    <img src={imageUrl} alt="Notification preview" onError={() => setPreviewImageFailed(true)} className="h-14 w-14 rounded-lg object-cover" />
                  )}
                </div>
                {destination && <p className="mt-3 text-[10px] text-[#f2ca50]/75">Opens {destinations.find(option => option.value === destination)?.label}</p>}
              </div>
            </div>
            <p className="mt-3 text-center text-[10px] text-[#d0c5af]/40">Preview only. FCM acceptance does not confirm device delivery.</p>
          </section>

          <section className="glass-card space-y-4 rounded-2xl p-5 md:p-6">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#f2ca50]"><span className="material-symbols-outlined text-base">history</span>Send history</h3>
              <button type="button" onClick={() => void refreshHistory()} disabled={loadingHistory} className="text-xs text-[#d0c5af]/55 hover:text-[#f2ca50] disabled:opacity-40">Refresh</button>
            </div>
            {loadingHistory ? <p className="py-8 text-center text-xs text-[#d0c5af]/45">Loading history...</p>
              : history.length === 0 ? <p className="py-8 text-center text-xs text-[#d0c5af]/45">No mobile sends recorded yet.</p>
                : <div className="max-h-[520px] space-y-3 overflow-y-auto pr-1">
                  {history.map(item => (
                    <article key={item.id} className="rounded-xl border border-white/10 bg-[#0c1321] p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="min-w-0 truncate text-xs font-bold text-[#dce2f6]">{item.title}</h4>
                        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-semibold ${
                          item.status === 'accepted' ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                            : item.status === 'failed' ? 'border-rose-500/25 bg-rose-500/10 text-rose-300'
                              : 'border-amber-500/25 bg-amber-500/10 text-amber-200'
                        }`}>{statusLabel(item.status)}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#d0c5af]/60">{item.body}</p>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#d0c5af]/45">
                        <span>{item.target_type === 'all' ? 'All users' : `${item.target_user_ids?.length ?? 0} selected user(s)`}</span>
                        <span>{item.accepted_count} FCM accepted · {item.failure_count} failed</span>
                      </div>
                      <p className="mt-2 text-[10px] text-[#d0c5af]/35">{new Date(item.sent_at || item.created_at).toLocaleString('en-IN')}</p>
                    </article>
                  ))}
                </div>}
            <p className="text-[10px] leading-relaxed text-[#d0c5af]/40">“Accepted” means FCM accepted the message request; it is not a confirmed device delivery.</p>
          </section>
        </aside>
      </div>

      {confirmAll && (
        <div className="fixed inset-0 z-[180] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="confirm-mobile-send">
          <button type="button" aria-label="Close confirmation" onClick={() => setConfirmAll(false)} className="absolute inset-0 bg-black/75 backdrop-blur-sm" />
          <div className="relative w-full max-w-md space-y-4 rounded-2xl border border-[#f2ca50]/20 bg-[#19202e] p-6 shadow-2xl">
            <span className="material-symbols-outlined text-3xl text-[#f2ca50]">campaign</span>
            <h3 id="confirm-mobile-send" className="font-serif-headline text-xl font-bold text-[#dce2f6]">Send to all users?</h3>
            <p className="text-sm leading-relaxed text-[#d0c5af]/70">This will send “{title.trim() || 'your notification'}” to every active registered Android device. FCM acceptance does not confirm delivery.</p>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={() => setConfirmAll(false)} disabled={sending} className="flex-1 rounded-xl border border-white/10 px-4 py-3 text-sm font-semibold text-[#d0c5af] hover:bg-white/5">Go back</button>
              <button type="button" onClick={() => void send(false)} disabled={sending} className="flex-1 rounded-xl bg-[#f2ca50] px-4 py-3 text-sm font-bold text-[#3c2f00] disabled:opacity-50">{sending ? 'Sending...' : 'Confirm send'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
