import { Component, type ErrorInfo, type ReactNode } from 'react';
import { disposeSketchWorker } from './sketchModel';
import { resetSegmenter } from './segmenter';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Error inesperado al renderizar el lienzo.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Loomis ErrorBoundary]', error, info.componentStack);
    disposeSketchWorker();
    resetSegmenter();
  }

  handleRetry = () => {
    disposeSketchWorker();
    resetSegmenter();
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-fallback" role="alert">
          <div className="error-card">
            <h1>Se produjo un problema con el lienzo</h1>
            <p>
              Puede deberse a falta de memoria gráfica en el navegador (por ejemplo, con una foto muy grande en Safari).
            </p>
            {this.state.message && <p className="error-detail">{this.state.message}</p>}
            <div className="row-buttons">
              <button className="btn primary" onClick={this.handleRetry}>
                Reintentar sin recargar
              </button>
              <button className="btn ghost" onClick={() => window.location.reload()}>
                Recargar aplicación
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
