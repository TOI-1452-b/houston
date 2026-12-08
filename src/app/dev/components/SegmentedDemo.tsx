"use client";
import { useState } from "react";
import { Segmented } from "@/components/ui/primitives";

export function SegmentedDemo() {
  const [v, setV] = useState("all");
  return (
    <Segmented
      value={v}
      onChange={setV}
      options={[
        { value: "all", label: "All" },
        { value: "tech", label: "Tech" },
        { value: "yc", label: "YC" },
        { value: "world", label: "World" },
      ]}
    />
  );
}
