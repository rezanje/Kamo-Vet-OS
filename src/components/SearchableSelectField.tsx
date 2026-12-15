"use client";

import { useState } from "react";
import { SearchableItemPicker } from "@/components/SearchableItemPicker";

export type SearchableSelectOption = { value: string; label: string; group?: string };

/**
 * Pengganti <select> yang bisa dicari dengan mengetik (bagian mana pun dari nama,
 * tanpa peduli huruf besar/kecil atau aksen). Nilai yang dikirim form tetap
 * persis `value` opsi (mis. "voucher:<uuid>") lewat input tersembunyi bernama `name`.
 */
export function SearchableSelectField({ name, options, defaultValue = "", required = false, placeholder = "Ketik untuk mencari", ariaLabel = "Pilihan", requiredMessage = "Pilih salah satu dari daftar.", inputId }: {
  name: string; options: SearchableSelectOption[]; defaultValue?: string; required?: boolean;
  placeholder?: string; ariaLabel?: string; requiredMessage?: string; inputId?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const items = options.map((o) => ({ id: o.value, code: "", name: o.label, group: o.group }));
  return (
    <SearchableItemPicker dropdown name={name} items={items} value={value} onChange={setValue}
      placeholder={placeholder} ariaLabel={ariaLabel} required={required} requiredMessage={requiredMessage} inputId={inputId} />
  );
}
