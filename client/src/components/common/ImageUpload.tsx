import { useEffect, useRef, useState } from 'react';

/** Port upload-image (preview + "Xóa ảnh") trong admin/js/script.js */
export function ImageUpload({
    name = 'avatar',
    label = 'Hình ảnh',
    currentUrl,
    file,
    onChange,
}: {
    name?: string;
    label?: string;
    currentUrl?: string;
    file: File | null;
    onChange: (file: File | null) => void;
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [preview, setPreview] = useState<string>('');

    useEffect(() => {
        if (!file) {
            setPreview('');
            return;
        }
        const url = URL.createObjectURL(file);
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [file]);

    const shown = preview || currentUrl || '';

    return (
        <div className="form-group">
            <label htmlFor={name}>{label}</label>
            <input
                ref={inputRef}
                type="file"
                className="form-control"
                id={name}
                name={name}
                accept="image/*"
                onChange={(e) => onChange(e.target.files?.[0] || null)}
            />
            {file && (
                <span
                    className="badge bg-danger badge-danger text-white p-2 ms-2 mt-2 d-inline-block"
                    role="button"
                    onClick={() => {
                        onChange(null);
                        if (inputRef.current) inputRef.current.value = '';
                    }}
                >
                    Xóa ảnh
                </span>
            )}
            {shown && <img src={shown} alt="preview" className="image-preview d-block mt-2" style={{ maxWidth: 200 }} />}
        </div>
    );
}
