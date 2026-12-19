import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** Class bổ sung cho ô nhập (vd py-2); mặc định py-2.5. */
  className?: string;
  /** Tên ô cho trình duyệt lưu mật khẩu (vd "password"). */
  name?: string;
  /** Gợi ý tự điền: "current-password" để Chrome hỏi lưu/tự điền. */
  autoComplete?: string;
}

/**
 * Ô nhập mật khẩu có nút con mắt ở cuối ô để hiện/ẩn mật khẩu (anh dặn
 * 11/12/2026) — tiêu chuẩn chung cho mọi ô mật khẩu trong app.
 */
export function PasswordInput({ value, onChange, placeholder, autoFocus, className, name, autoComplete }: Props) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        type={show ? 'text' : 'password'}
        name={name}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full px-3.5 pr-11 border border-stone-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-red-700 ${className ?? 'py-2.5'}`}
      />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-stone-500 hover:text-stone-800 hover:bg-stone-100 cursor-pointer"
        title={show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
        aria-label={show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
      >
        {show ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
      </button>
    </div>
  );
}
