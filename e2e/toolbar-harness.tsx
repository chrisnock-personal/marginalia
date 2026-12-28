// Test-only page: mounts the real Editor with sample Markdown so the toolbar
// can be checked in a real browser without signing in or reading a repo.
import { createRoot } from 'react-dom/client'
import Editor from '../src/client/Editor'
import '../src/client/styles.css'

const sample = 'Sample README text for the toolbar test. No real data.\n\nA second line of sample text.'

function Harness() {
  return (
    <Editor
      documentKey="toolbar-test"
      docPath="README.md"
      markdown={sample}
      sourceMarkdown={sample}
      comments={[]}
      resolveSrc={(src) => src}
      onAsset={() => {}}
      onChange={() => {}}
      onAddComment={() => {}}
    />
  )
}

createRoot(document.getElementById('root')!).render(<Harness />)
