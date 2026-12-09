import React from 'react';
import './UnicornPongEntry.css';

// The shared classic script delegates clicks, including buttons mounted by React.
// Rendering this entry never starts animation or installs an idle timer.
export default function UnicornPongEntry() {
  return <footer className="unicorn-pong-entry">
    <button type="button" data-unicorn-pong aria-haspopup="dialog">
      <img src={`${import.meta.env.BASE_URL}brand/unicorn-head.svg`} width="32" height="32" alt="" />
      <span>Unicorn Pong screensaver</span>
    </button>
  </footer>;
}
