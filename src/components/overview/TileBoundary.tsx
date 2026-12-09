"use client";
import { Component } from "react";

/** Keeps one failing widget from taking the whole overview down. */
export class TileBoundary extends Component<{ title: string; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="bg-card border-border flex h-full min-w-0 flex-col gap-3 rounded-[24px] border p-7">
        <span className="tile-title">{this.props.title}</span>
        <span className="text-muted text-sm">This widget could not load. It will try again on the next refresh.</span>
      </section>
    );
  }
}
