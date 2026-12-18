import React, { useState } from 'react';
import { api } from '../api.js';

export default function ChatPanel({ quote, usingFixtures, onQuoteUpdated }) {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  async function handleSend(e) {
    e.preventDefault();
    if (!message.trim()) return;
    setSending(true);
    setError(null);
    try {
      const result = await api.sendChat(quote.id, message.trim());
      setMessage('');
      onQuoteUpdated(result.quote);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel chat-panel">
      <h2>Chat intake</h2>
      {usingFixtures && (
        <p className="fixtures-banner">
          Fixtures mode: GEMINI_API_KEY is not set, so this chat replays a scripted demo
          conversation (ignores what you type) to reach a complete sample job. Set
          GEMINI_API_KEY to use live Gemini.
        </p>
      )}
      <div className="chat-log">
        {quote.chatHistory.length === 0 && (
          <p className="chat-empty">Send a message to start the intake conversation.</p>
        )}
        {quote.chatHistory.map((turn, i) => (
          <div key={i} className={`chat-bubble chat-${turn.role}`}>
            {turn.text}
          </div>
        ))}
      </div>
      {error && <p className="error-text">{error}</p>}
      <form className="chat-input-row" onSubmit={handleSend}>
        <input
          type="text"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Type a message..."
          disabled={sending || quote.status === 'finalized'}
        />
        <button type="submit" disabled={sending || quote.status === 'finalized'}>
          {sending ? '...' : 'Send'}
        </button>
      </form>
    </section>
  );
}
