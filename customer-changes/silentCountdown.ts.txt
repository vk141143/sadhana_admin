// No persistence or legacy Sadhana completion callbacks.
export class SilentCountdown {
  private deadline = 0;
  private remaining = 0;
  state: 'idle' | 'running' | 'paused' | 'complete' | 'stopped' = 'idle';
  constructor(private now = () => Date.now()) {}
  start(minutes: number) {
    this.remaining = minutes * 60000;
    this.deadline = this.now() + this.remaining;
    this.state = 'running';
  }
  tick() {
    if (this.state === 'running') {
      this.remaining = Math.max(0, this.deadline - this.now());
      if (!this.remaining) this.state = 'complete';
    }
    return Math.ceil(this.remaining / 1000);
  }
  pause() { this.tick(); if (this.state === 'running') this.state = 'paused'; }
  resume() { if (this.state === 'paused') { this.deadline = this.now() + this.remaining; this.state = 'running'; } }
  stop() { this.state = 'stopped'; this.remaining = 0; }
}
