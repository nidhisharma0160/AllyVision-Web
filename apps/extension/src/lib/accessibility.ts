export function announceStatus(message: string): void {
  const existing = document.getElementById('allyvision-live-region');
  const region = existing ?? document.createElement('div');

  region.id = 'allyvision-live-region';
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  region.setAttribute('aria-atomic', 'true');
  region.style.position = 'absolute';
  region.style.width = '1px';
  region.style.height = '1px';
  region.style.overflow = 'hidden';
  region.style.clip = 'rect(1px, 1px, 1px, 1px)';

  if (!existing) {
    document.body.appendChild(region);
  }

  region.textContent = '';
  window.setTimeout(() => {
    region.textContent = message;
  }, 50);
}
