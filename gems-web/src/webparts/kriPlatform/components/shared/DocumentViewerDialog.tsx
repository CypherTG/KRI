import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import DescriptionIcon from '@mui/icons-material/Description';
import DownloadIcon from '@mui/icons-material/Download';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { getStoredAuthToken } from '../../../../types/kri';

export interface DocumentViewerTarget {
  title: string;
  fileName: string;
  apiUrl: string;
  contentType?: string;
}

interface DocumentViewerDialogProps {
  document: DocumentViewerTarget | null;
  onClose: () => void;
}

function previewKind(fileName: string, mime: string): 'image' | 'pdf' | 'text' | 'other' {
  const lowerMime = String(mime || '').toLowerCase();
  const lowerName = String(fileName || '').toLowerCase();
  if (lowerMime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|avif)$/.test(lowerName)) {
    return 'image';
  }
  if (lowerMime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return 'pdf';
  }
  if (lowerMime.startsWith('text/') || lowerName.endsWith('.txt')) {
    return 'text';
  }
  return 'other';
}

export default function DocumentViewerDialog({ document: target, onClose }: DocumentViewerDialogProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [objectUrl, setObjectUrl] = useState('');
  const [detectedType, setDetectedType] = useState('');

  useEffect(() => {
    if (!target) {
      setObjectUrl('');
      setDetectedType('');
      setError('');
      return;
    }

    const controller = new AbortController();
    let createdUrl = '';
    setLoading(true);
    setError('');
    setObjectUrl('');
    setDetectedType(target.contentType || '');

    const storedToken = getStoredAuthToken();
    fetch(target.apiUrl, {
      credentials: 'include',
      signal: controller.signal,
      headers: storedToken ? { Authorization: `Bearer ${storedToken}` } : undefined,
    })
      .then(async (res) => {
        if (!res.ok) {
          let message = `Unable to load document (${res.status}).`;
          try {
            const body = await res.json();
            if (body?.error) message = String(body.error);
          } catch {
            // keep default status error
          }
          throw new Error(message);
        }
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        setDetectedType(blob.type || target.contentType || '');
        setObjectUrl(createdUrl);
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError') return;
        setError(err?.message || 'Could not load this document.');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [target]);

  const handleDownload = () => {
    if (!objectUrl || !target) return;
    const anchor = window.document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = target.fileName || 'document';
    window.document.body.appendChild(anchor);
    anchor.click();
    window.document.body.removeChild(anchor);
  };

  const kind = target ? previewKind(target.fileName, detectedType) : 'other';

  return (
    <Dialog open={Boolean(target)} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
          borderBottom: '1px solid #E8ECF0',
          pb: 1.5,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 800, fontSize: '1rem', color: '#1A1D23', wordBreak: 'break-word' }}>
            {target?.title || target?.fileName || 'Document Viewer'}
          </Typography>
          {target?.fileName && target.fileName !== target.title && (
            <Typography sx={{ fontSize: '0.75rem', color: '#7B8FA6' }}>{target.fileName}</Typography>
          )}
        </Box>
        <IconButton size="small" onClick={onClose} aria-label="Close document viewer">
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ p: 2, bgcolor: '#F8FAFC', minHeight: 360, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        {loading ? (
          <Stack alignItems="center" spacing={1.5} sx={{ py: 8 }}>
            <CircularProgress size={32} sx={{ color: '#0D9488' }} />
            <Typography sx={{ fontSize: '0.85rem', color: '#64748B' }}>
              Loading document securely...
            </Typography>
          </Stack>
        ) : error ? (
          <Alert severity="error" sx={{ borderRadius: 2 }}>
            {error}
          </Alert>
        ) : !objectUrl ? null : kind === 'image' ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', p: 1 }}>
            <img
              src={objectUrl}
              alt={target?.fileName || 'Document'}
              style={{ maxWidth: '100%', maxHeight: '72vh', objectFit: 'contain', borderRadius: 8 }}
            />
          </Box>
        ) : kind === 'pdf' || kind === 'text' ? (
          <Box
            component="iframe"
            src={objectUrl}
            title={target?.fileName || 'Document preview'}
            sx={{ width: '100%', height: '72vh', border: '1px solid #E2E8F0', borderRadius: 2, bgcolor: '#FFFFFF' }}
          />
        ) : (
          <Stack alignItems="center" spacing={1.5} sx={{ py: 6, px: 2, textAlign: 'center' }}>
            <DescriptionIcon sx={{ fontSize: 48, color: '#64748B' }} />
            <Typography sx={{ fontWeight: 700, color: '#1A1D23' }}>{target?.fileName}</Typography>
            <Typography sx={{ fontSize: '0.84rem', color: '#64748B', maxWidth: 420 }}>
              Inline browser preview is not supported for this Office/binary format. Click Download below to open it locally.
            </Typography>
            <Button variant="contained" startIcon={<DownloadIcon />} onClick={handleDownload} sx={{ mt: 1, fontWeight: 700, borderRadius: 2 }}>
              Download Document
            </Button>
          </Stack>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 2.5, py: 1.5, borderTop: '1px solid #E8ECF0', justifyContent: 'space-between' }}>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {objectUrl && (
            <>
              <Button
                size="small"
                variant="contained"
                startIcon={<DownloadIcon />}
                onClick={handleDownload}
                sx={{ fontWeight: 700, borderRadius: 2, bgcolor: '#0D9488', '&:hover': { bgcolor: '#0F766E' } }}
              >
                Download
              </Button>
              <Button
                size="small"
                variant="outlined"
                startIcon={<OpenInNewIcon />}
                onClick={() => window.open(objectUrl, '_blank', 'noopener,noreferrer')}
                sx={{ fontWeight: 700, borderRadius: 2 }}
              >
                Open in New Tab
              </Button>
            </>
          )}
        </Box>
        <Button onClick={onClose} sx={{ fontWeight: 600 }}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
