import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useExplorerStore } from '../../store/useExplorerStore';
import { FolderDiffModal } from './FolderDiffModal';

describe('FolderDiffModal', () => {
  beforeEach(() => {
    useExplorerStore.setState({
      folderDiffOpen: false,
      folderDiffLeft: '',
      folderDiffRight: '',
    });
  });

  afterEach(() => {
    cleanup();
    useExplorerStore.setState({
      folderDiffOpen: false,
      folderDiffLeft: '',
      folderDiffRight: '',
    });
  });

  it('renders when opened and returns to main screen when close button is clicked', () => {
    render(<FolderDiffModal />);
    expect(screen.queryByText('So sánh Diff Thư mục giữa 2 Panel')).toBeNull();

    act(() => {
      useExplorerStore.getState().openFolderDiff('C:\\A', 'C:\\B');
    });

    expect(screen.getByText('So sánh Diff Thư mục giữa 2 Panel')).toBeTruthy();
    expect(useExplorerStore.getState().folderDiffOpen).toBe(true);

    const closeBtn = screen.getByRole('button', { name: 'Đóng So sánh Thư mục' });
    fireEvent.click(closeBtn);

    expect(useExplorerStore.getState().folderDiffOpen).toBe(false);
    expect(screen.queryByText('So sánh Diff Thư mục giữa 2 Panel')).toBeNull();
  });

  it('closes history popover first on Escape, then closes modal on second Escape', () => {
    render(<FolderDiffModal />);

    act(() => {
      useExplorerStore.getState().openFolderDiff('C:\\A', 'C:\\B');
    });

    const historyBtn = screen.getByTitle('Lịch sử & Phiên đã lưu');
    fireEvent.click(historyBtn);
    expect(screen.getByPlaceholderText('Tìm trong lịch sử...')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByPlaceholderText('Tìm trong lịch sử...')).toBeNull();
    expect(useExplorerStore.getState().folderDiffOpen).toBe(true);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useExplorerStore.getState().folderDiffOpen).toBe(false);
    expect(screen.queryByText('So sánh Diff Thư mục giữa 2 Panel')).toBeNull();
  });

  it('closes modal when clicking the backdrop in un-maximized mode', () => {
    render(<FolderDiffModal />);

    act(() => {
      useExplorerStore.getState().openFolderDiff('C:\\A', 'C:\\B');
    });

    const restoreBtn = screen.getByTitle('Thu nhỏ cửa sổ');
    fireEvent.click(restoreBtn);

    const heading = screen.getByText('So sánh Diff Thư mục giữa 2 Panel');
    const backdrop = heading.closest('.fixed.inset-0') as HTMLElement;
    expect(backdrop).toBeTruthy();

    fireEvent.click(backdrop);
    expect(useExplorerStore.getState().folderDiffOpen).toBe(false);
    expect(screen.queryByText('So sánh Diff Thư mục giữa 2 Panel')).toBeNull();
  });

  it('pre-fills Left and Right when opened with autoRun option', () => {
    render(<FolderDiffModal />);

    act(() => {
      useExplorerStore.getState().openFolderDiff('C:\\FolderLeft', 'C:\\FolderRight', {
        autoRun: true,
      });
    });

    expect(useExplorerStore.getState().folderDiffOpen).toBe(true);
    expect(useExplorerStore.getState().folderDiffAutoRun).toBe(true);
    expect(
      (screen.getByPlaceholderText('Đường dẫn thư mục bên Trái...') as HTMLInputElement).value,
    ).toBe('C:\\FolderLeft');
    expect(
      (screen.getByPlaceholderText('Đường dẫn thư mục bên Phải...') as HTMLInputElement).value,
    ).toBe('C:\\FolderRight');
  });

  it('shows guidance toast when Alt+P is pressed without selected files', () => {
    useExplorerStore.setState({ toasts: [] });
    render(<FolderDiffModal />);

    act(() => {
      useExplorerStore.getState().openFolderDiff('C:\\A', 'C:\\B');
    });

    fireEvent.keyDown(window, { key: 'p', altKey: true });

    const toasts = useExplorerStore.getState().toasts;
    expect(toasts.some((t) => t.message.includes('Alt+P'))).toBe(true);
  });

  it('still triggers Alt+P when focus is on a checkbox input', () => {
    useExplorerStore.setState({ toasts: [] });
    render(<FolderDiffModal />);

    act(() => {
      useExplorerStore.getState().openFolderDiff('C:\\A', 'C:\\B');
    });

    const checkbox = screen.getByLabelText('Đệ quy thư mục con') as HTMLInputElement;
    checkbox.focus();
    fireEvent.keyDown(checkbox, { key: 'p', code: 'KeyP', altKey: true });

    const toasts = useExplorerStore.getState().toasts;
    expect(toasts.some((t) => t.message.includes('Alt+P'))).toBe(true);
  });

  it('renders and toggles the fuzzy match names checkbox', () => {
    render(<FolderDiffModal />);

    act(() => {
      useExplorerStore.getState().openFolderDiff('C:\\A', 'C:\\B');
    });

    const fuzzyCheckbox = screen.getByLabelText('So sánh tên tương đối') as HTMLInputElement;
    expect(fuzzyCheckbox.checked).toBe(false);

    fireEvent.click(fuzzyCheckbox);
    expect(fuzzyCheckbox.checked).toBe(true);
  });
});
