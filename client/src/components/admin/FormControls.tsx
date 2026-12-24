import { useEffect, useRef, useState } from 'react';
import { Editor } from '@tinymce/tinymce-react';

export { ImageUpload } from '../common/ImageUpload';

/** Port upload-audio (nghe thử + "Xóa âm thanh") */
export function AudioUpload({
    name = 'audio',
    label = 'Âm thanh',
    currentUrl,
    file,
    required,
    onChange,
}: {
    name?: string;
    label?: string;
    currentUrl?: string;
    file: File | null;
    required?: boolean;
    onChange: (file: File | null) => void;
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [preview, setPreview] = useState('');

    useEffect(() => {
        if (!file) {
            setPreview('');
            return;
        }
        const url = URL.createObjectURL(file);
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [file]);

    const src = preview || currentUrl || '';

    return (
        <div className="form-group">
            <label htmlFor={name}>{label}</label>
            <input
                ref={inputRef}
                type="file"
                className="form-control"
                id={name}
                name={name}
                accept="audio/*"
                required={required && !currentUrl}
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
                    Xóa âm thanh
                </span>
            )}
            {src && <audio controls src={src} className="d-block mt-2" preload="metadata" />}
        </div>
    );
}

/** Port textarea.textarea-mce (TinyMCE self-host tại /tinymce) */
export function RichTextEditor({
    id,
    value,
    onChange,
    height = 300,
}: {
    id: string;
    value: string;
    onChange: (html: string) => void;
    height?: number;
}) {
    return (
        <Editor
            id={id}
            tinymceScriptSrc="/tinymce/tinymce.min.js"
            licenseKey="gpl"
            value={value}
            onEditorChange={(html) => onChange(html)}
            init={{
                height,
                menubar: false,
                promotion: false,
                branding: false,
                plugins: 'advlist autolink lists link image charmap preview anchor searchreplace visualblocks code fullscreen insertdatetime media table help wordcount',
                toolbar:
                    'undo redo | blocks | bold italic forecolor | alignleft aligncenter alignright alignjustify | bullist numlist outdent indent | link image | removeformat | code',
            }}
        />
    );
}

/** Radio Hoạt động / Dừng hoạt động dùng lại ở mọi form */
export function StatusRadios({ value, onChange }: { value: string; onChange: (status: string) => void }) {
    return (
        <div className="mb-3">
            <div className="form-group form-check form-check-inline">
                <input
                    type="radio"
                    className="form-check-input"
                    id="statusActive"
                    name="status"
                    value="active"
                    checked={value === 'active'}
                    onChange={() => onChange('active')}
                />
                <label htmlFor="statusActive" className="form-check-label">
                    Hoạt động
                </label>
            </div>
            <div className="form-group form-check form-check-inline">
                <input
                    type="radio"
                    className="form-check-input"
                    id="statusInactive"
                    name="status"
                    value="inactive"
                    checked={value === 'inactive'}
                    onChange={() => onChange('inactive')}
                />
                <label htmlFor="statusInactive" className="form-check-label">
                    Dừng hoạt động
                </label>
            </div>
        </div>
    );
}
