use serde::{Deserialize, Serialize};

pub mod widgets;

#[cfg(target_arch = "wasm32")]
mod web;

#[derive(Deserialize)]
pub struct Node {
    pub id: u32,
    pub kind: String,
    pub props: serde_json::Value,
    pub children: Vec<Node>,
}

#[derive(Serialize)]
pub struct Event {
    pub id: u32,
    pub name: String,
    pub value: serde_json::Value,
}

#[derive(Deserialize, Default)]
pub struct Commit {
    pub revision: u32,
    pub nodes: Vec<Node>,
    #[serde(default)]
    ack: u32,
    #[serde(skip)]
    serial: u32,
    #[serde(skip)]
    edits: std::collections::HashMap<u32, (u32, serde_json::Value)>,
}

impl Commit {
    pub fn parse(json: &str) -> Result<Self, String> {
        let frame: Self = serde_json::from_str(json).map_err(|e| e.to_string())?;
        let mut ids = std::collections::HashSet::new();
        let mut stack: Vec<_> = frame.nodes.iter().collect();
        while let Some(node) = stack.pop() {
            if !widgets::supports(&node.kind) {
                return Err(format!("Unknown CPUI widget {}", node.kind));
            }
            if !node.props.is_object() || !ids.insert(node.id) {
                return Err(format!("Invalid props or duplicate id {}", node.id));
            }
            stack.extend(&node.children);
        }
        Ok(frame)
    }

    // CPUI can declare a view several times before React gets to run.
    // Keep the latest edit across those passes and older commits in flight.
    fn apply_edits(&mut self) {
        if self.edits.is_empty() {
            return;
        }
        let mut stack: Vec<_> = self.nodes.iter_mut().collect();
        while let Some(node) = stack.pop() {
            if let Some((_, value)) = self.edits.get(&node.id) {
                node.props["value"] = value.clone();
            }
            stack.extend(&mut node.children);
        }
    }

    pub fn replace(&mut self, mut next: Commit) {
        next.serial = self.serial;
        next.edits = std::mem::take(&mut self.edits);
        next.edits.retain(|_, (stamp, _)| *stamp > next.ack);
        next.apply_edits();
        *self = next;
    }

    pub fn draw(&mut self, ui: &mut cpui::Ui<'_>) -> Option<String> {
        let mut events = Vec::new();
        widgets::draw(ui, &self.nodes, &mut events);
        if events.is_empty() {
            return None;
        }
        self.serial += 1;
        for e in &events {
            if e.name == "onChange" {
                self.edits.insert(e.id, (self.serial, e.value.clone()));
            }
        }
        self.apply_edits();
        let batch =
            serde_json::json!({"revision":self.revision, "serial":self.serial, "events":events});
        Some(batch.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn text(ack: u32, value: &str) -> Commit {
        Commit::parse(
            &json!({"revision":1,"ack":ack,"nodes":[
                {"kind":"TextInput","id":4,"props":{"value":value},"children":[]}
            ]})
            .to_string(),
        )
        .unwrap()
    }

    #[test]
    fn a_late_commit_cannot_overwrite_newer_input() {
        let mut frame = text(0, "");
        frame.serial = 2;
        frame.edits.insert(4, (2, json!("ab")));
        frame.replace(text(1, "a"));
        assert_eq!(frame.nodes[0].props["value"], "ab");
        frame.replace(text(2, "AB"));
        assert_eq!(frame.nodes[0].props["value"], "AB");
        assert!(frame.edits.is_empty());
        assert_eq!(frame.serial, 2);
    }

    #[test]
    fn invalid_nodes_never_reach_the_draw_loop() {
        let n = json!({"id":1,"kind":"Button","props":{},"children":[]});
        assert!(Commit::parse(&json!({"revision":1,"nodes":[n,n]}).to_string()).is_err());
        assert!(
            Commit::parse(
                &json!({"revision":1,"nodes":[
                    {"id":1,"kind":"unknown","props":{},"children":[]}
                ]})
                .to_string()
            )
            .is_err()
        );
    }
}
