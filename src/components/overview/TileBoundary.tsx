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
      <section data-card="" className="bg-card border-border rounded-card flex h-full min-w-0 flex-col gap-3 border p-5">
        <span className="tile-title">{this.props.title}</span>
        <span className="text-bad text-[13px]">This widget could not load. It will try again on the next refresh.</span>
      </section>
    );
  }
}
