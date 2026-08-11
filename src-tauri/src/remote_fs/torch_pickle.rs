use std::collections::HashMap;

use crate::remote_fs::types::RemoteTorchValueNode;

const MAX_PICKLE_OPS: usize = 250_000;
const MAX_PICKLE_STACK: usize = 50_000;
const MAX_PICKLE_MEMO: usize = 50_000;
const MAX_CLONED_OBJECT_NODES: usize = 2_000_000;
const MAX_PICKLE_VALUE_BYTES: usize = 1024 * 1024;
const MAX_VALUE_NODES: usize = 50_000;
const MAX_VALUE_DEPTH: usize = 64;
const MAX_SUMMARY_CHARS: usize = 512;

#[derive(Debug, Clone, PartialEq)]
enum Object {
    Class {
        module: String,
        name: String,
    },
    Int(i64),
    Float(f64),
    String(String),
    Bool(bool),
    None,
    Bytes(usize),
    Tuple(Vec<Object>),
    List(Vec<Object>),
    Dict(Vec<(Object, Object)>),
    Set(Vec<Object>),
    Mark,
    Persistent(Box<Object>),
    Call {
        callable: Box<Object>,
        args: Box<Object>,
    },
    Instance {
        class: Box<Object>,
        state: Box<Object>,
    },
}

#[derive(Debug)]
pub struct PickleTree {
    pub nodes: Vec<RemoteTorchValueNode>,
    pub truncated: bool,
}

pub fn parse_pickle_tree(data: &[u8]) -> Result<PickleTree, String> {
    let object = Parser::new(data).parse()?;
    let mut builder = TreeBuilder::default();
    builder.add_node(None, "root".to_string(), &object, 0)?;
    Ok(PickleTree {
        nodes: builder.nodes,
        truncated: builder.truncated,
    })
}

struct Parser<'a> {
    data: &'a [u8],
    cursor: usize,
    stack: Vec<Object>,
    memo: HashMap<u32, Object>,
    next_memo: u32,
    operations: usize,
    cloned_object_nodes: usize,
}

impl<'a> Parser<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            cursor: 0,
            stack: Vec::new(),
            memo: HashMap::new(),
            next_memo: 0,
            operations: 0,
            cloned_object_nodes: 0,
        }
    }

    fn parse(mut self) -> Result<Object, String> {
        loop {
            self.operations += 1;
            if self.operations > MAX_PICKLE_OPS {
                return Err("pickle opcode limit exceeded".to_string());
            }
            let opcode = self.read_u8()?;
            match opcode {
                0x80 => {
                    let protocol = self.read_u8()?;
                    if protocol > 5 {
                        return Err(format!("pickle protocol {protocol} is not supported"));
                    }
                }
                0x95 => {
                    let frame_size = self.read_u64()?;
                    if frame_size > self.remaining() as u64 {
                        return Err("pickle frame exceeds data.pkl".to_string());
                    }
                }
                b'c' => {
                    let module = self.read_line()?;
                    let name = self.read_line()?;
                    self.push(Object::Class { module, name })?;
                }
                0x93 => {
                    let name = self.pop_string("STACK_GLOBAL name")?;
                    let module = self.pop_string("STACK_GLOBAL module")?;
                    self.push(Object::Class { module, name })?;
                }
                b'N' => self.push(Object::None)?,
                0x88 => self.push(Object::Bool(true))?,
                0x89 => self.push(Object::Bool(false))?,
                b'J' => {
                    let value = self.read_i32()?;
                    self.push(Object::Int(value as i64))?;
                }
                b'K' => {
                    let value = self.read_u8()?;
                    self.push(Object::Int(value as i64))?;
                }
                b'M' => {
                    let value = self.read_u16()?;
                    self.push(Object::Int(value as i64))?;
                }
                0x8a => {
                    let size = self.read_u8()? as usize;
                    let bytes = self.read_bytes(size)?;
                    self.push(Object::Int(decode_signed_little_endian(bytes)?))?;
                }
                0x8b => {
                    let size = self.read_u32()? as usize;
                    let bytes = self.read_bytes_limited(size, "LONG4")?;
                    self.push(Object::Int(decode_signed_little_endian(bytes)?))?;
                }
                b'G' => {
                    let bytes = self.read_bytes(8)?;
                    self.push(Object::Float(f64::from_be_bytes(bytes.try_into().unwrap())))?;
                }
                b'X' => {
                    let size = self.read_u32()? as usize;
                    let value = self.read_utf8(size, "BINUNICODE")?;
                    self.push(Object::String(value))?;
                }
                0x8c => {
                    let size = self.read_u8()? as usize;
                    let value = self.read_utf8(size, "SHORT_BINUNICODE")?;
                    self.push(Object::String(value))?;
                }
                0x8d => {
                    let size = usize::try_from(self.read_u64()?)
                        .map_err(|_| "BINUNICODE8 length is too large".to_string())?;
                    let value = self.read_utf8(size, "BINUNICODE8")?;
                    self.push(Object::String(value))?;
                }
                b'T' | b'B' => {
                    let size = self.read_u32()? as usize;
                    self.read_bytes_limited(size, "BINBYTES")?;
                    self.push(Object::Bytes(size))?;
                }
                b'U' | b'C' => {
                    let size = self.read_u8()? as usize;
                    self.read_bytes_limited(size, "SHORT_BINBYTES")?;
                    self.push(Object::Bytes(size))?;
                }
                0x8e | 0x96 => {
                    let size = usize::try_from(self.read_u64()?)
                        .map_err(|_| "BINBYTES8 length is too large".to_string())?;
                    self.read_bytes_limited(size, "BINBYTES8")?;
                    self.push(Object::Bytes(size))?;
                }
                b'(' => self.push(Object::Mark)?,
                b')' => self.push(Object::Tuple(Vec::new()))?,
                b't' => {
                    let values = self.pop_to_mark()?;
                    self.push(Object::Tuple(values))?;
                }
                0x85 => {
                    let value = self.pop()?;
                    self.push(Object::Tuple(vec![value]))?;
                }
                0x86 => {
                    let second = self.pop()?;
                    let first = self.pop()?;
                    self.push(Object::Tuple(vec![first, second]))?;
                }
                0x87 => {
                    let third = self.pop()?;
                    let second = self.pop()?;
                    let first = self.pop()?;
                    self.push(Object::Tuple(vec![first, second, third]))?;
                }
                b']' => self.push(Object::List(Vec::new()))?,
                b'l' => {
                    let values = self.pop_to_mark()?;
                    self.push(Object::List(values))?;
                }
                b'a' => {
                    let value = self.pop()?;
                    self.list_mut()?.push(value);
                }
                b'e' => {
                    let values = self.pop_to_mark()?;
                    self.list_mut()?.extend(values);
                }
                b'}' => self.push(Object::Dict(Vec::new()))?,
                b'd' => {
                    let values = self.pop_to_mark()?;
                    self.push(Object::Dict(dict_pairs(values)?))?;
                }
                b's' => {
                    let value = self.pop()?;
                    let key = self.pop()?;
                    self.dict_mut()?.push((key, value));
                }
                b'u' => {
                    let values = self.pop_to_mark()?;
                    self.dict_mut()?.extend(dict_pairs(values)?);
                }
                0x8f => self.push(Object::Set(Vec::new()))?,
                0x90 => {
                    let values = self.pop_to_mark()?;
                    self.set_mut()?.extend(values);
                }
                0x91 => {
                    let values = self.pop_to_mark()?;
                    self.push(Object::Set(values))?;
                }
                b'Q' => {
                    let value = self.pop()?;
                    self.push(Object::Persistent(Box::new(value)))?;
                }
                b'R' => self.reduce()?,
                0x81 => {
                    let args = self.pop()?;
                    let callable = self.pop()?;
                    self.push(Object::Call {
                        callable: Box::new(callable),
                        args: Box::new(args),
                    })?;
                }
                b'b' => self.build()?,
                b'q' => {
                    let index = self.read_u8()? as u32;
                    self.memo_put(index)?;
                }
                b'r' => {
                    let index = self.read_u32()?;
                    self.memo_put(index)?;
                }
                b'h' => {
                    let index = self.read_u8()? as u32;
                    self.memo_get(index)?;
                }
                b'j' => {
                    let index = self.read_u32()?;
                    self.memo_get(index)?;
                }
                0x94 => {
                    let index = self.next_memo;
                    self.memo_put(index)?;
                }
                b'0' => {
                    self.pop()?;
                }
                b'1' => {
                    self.pop_to_mark()?;
                }
                b'2' => {
                    let value = self
                        .stack
                        .last()
                        .ok_or_else(|| "DUP on an empty pickle stack".to_string())?;
                    let complexity = object_complexity(value, MAX_CLONED_OBJECT_NODES);
                    let value = value.clone();
                    self.record_clone(complexity)?;
                    self.push(value)?;
                }
                b'.' => {
                    let value = self.pop()?;
                    if self.stack.iter().any(|value| matches!(value, Object::Mark)) {
                        return Err("pickle stopped with an open MARK".to_string());
                    }
                    return Ok(value);
                }
                unsupported => {
                    return Err(format!(
                        "unsupported safe pickle opcode 0x{unsupported:02x}"
                    ));
                }
            }
        }
    }

    fn reduce(&mut self) -> Result<(), String> {
        let args = self.pop()?;
        let callable = self.pop()?;
        if matches!(
            &callable,
            Object::Class { module, name }
                if module == "collections" && (name == "OrderedDict" || name == "defaultdict")
        ) {
            self.push(Object::Dict(Vec::new()))
        } else {
            self.push(Object::Call {
                callable: Box::new(callable),
                args: Box::new(args),
            })
        }
    }

    fn build(&mut self) -> Result<(), String> {
        let state = self.pop()?;
        let object = self.pop()?;
        match (object, state) {
            (Object::Dict(mut values), Object::Dict(mut state)) => {
                values.append(&mut state);
                self.push(Object::Dict(values))
            }
            (object, state) => self.push(Object::Instance {
                class: Box::new(object),
                state: Box::new(state),
            }),
        }
    }

    fn push(&mut self, value: Object) -> Result<(), String> {
        if self.stack.len() >= MAX_PICKLE_STACK {
            return Err("pickle stack limit exceeded".to_string());
        }
        self.stack.push(value);
        Ok(())
    }

    fn pop(&mut self) -> Result<Object, String> {
        self.stack
            .pop()
            .ok_or_else(|| "unexpected empty pickle stack".to_string())
    }

    fn pop_string(&mut self, context: &str) -> Result<String, String> {
        match self.pop()? {
            Object::String(value) => Ok(value),
            _ => Err(format!("{context} is not a string")),
        }
    }

    fn pop_to_mark(&mut self) -> Result<Vec<Object>, String> {
        let index = self
            .stack
            .iter()
            .rposition(|value| matches!(value, Object::Mark))
            .ok_or_else(|| "pickle MARK was not found".to_string())?;
        let values = self.stack.split_off(index + 1);
        self.stack.pop();
        Ok(values)
    }

    fn list_mut(&mut self) -> Result<&mut Vec<Object>, String> {
        match self.stack.last_mut() {
            Some(Object::List(values)) => Ok(values),
            _ => Err("pickle APPEND target is not a list".to_string()),
        }
    }

    fn dict_mut(&mut self) -> Result<&mut Vec<(Object, Object)>, String> {
        match self.stack.last_mut() {
            Some(Object::Dict(values)) => Ok(values),
            _ => Err("pickle SETITEM target is not a dictionary".to_string()),
        }
    }

    fn set_mut(&mut self) -> Result<&mut Vec<Object>, String> {
        match self.stack.last_mut() {
            Some(Object::Set(values)) => Ok(values),
            _ => Err("pickle ADDITEMS target is not a set".to_string()),
        }
    }

    fn memo_put(&mut self, index: u32) -> Result<(), String> {
        if self.memo.len() >= MAX_PICKLE_MEMO && !self.memo.contains_key(&index) {
            return Err("pickle memo limit exceeded".to_string());
        }
        let value = self
            .stack
            .last()
            .ok_or_else(|| "cannot memoize an empty pickle stack".to_string())?;
        let complexity = object_complexity(value, MAX_CLONED_OBJECT_NODES);
        let value = value.clone();
        self.record_clone(complexity)?;
        self.memo.insert(index, value);
        self.next_memo = self.next_memo.max(index.saturating_add(1));
        Ok(())
    }

    fn memo_get(&mut self, index: u32) -> Result<(), String> {
        let value = self
            .memo
            .get(&index)
            .ok_or_else(|| format!("pickle memo {index} is missing"))?;
        let complexity = object_complexity(value, MAX_CLONED_OBJECT_NODES);
        let value = value.clone();
        self.record_clone(complexity)?;
        self.push(value)
    }

    fn record_clone(&mut self, complexity: usize) -> Result<(), String> {
        self.cloned_object_nodes = self
            .cloned_object_nodes
            .checked_add(complexity)
            .ok_or_else(|| "pickle clone budget overflowed".to_string())?;
        if self.cloned_object_nodes > MAX_CLONED_OBJECT_NODES {
            return Err("pickle object clone budget exceeded".to_string());
        }
        Ok(())
    }

    fn read_u8(&mut self) -> Result<u8, String> {
        let value = *self
            .data
            .get(self.cursor)
            .ok_or_else(|| "data.pkl ended unexpectedly".to_string())?;
        self.cursor += 1;
        Ok(value)
    }

    fn read_u16(&mut self) -> Result<u16, String> {
        Ok(u16::from_le_bytes(self.read_bytes(2)?.try_into().unwrap()))
    }

    fn read_u32(&mut self) -> Result<u32, String> {
        Ok(u32::from_le_bytes(self.read_bytes(4)?.try_into().unwrap()))
    }

    fn read_i32(&mut self) -> Result<i32, String> {
        Ok(i32::from_le_bytes(self.read_bytes(4)?.try_into().unwrap()))
    }

    fn read_u64(&mut self) -> Result<u64, String> {
        Ok(u64::from_le_bytes(self.read_bytes(8)?.try_into().unwrap()))
    }

    fn read_bytes(&mut self, size: usize) -> Result<&'a [u8], String> {
        let end = self
            .cursor
            .checked_add(size)
            .ok_or_else(|| "pickle byte range overflowed".to_string())?;
        let value = self
            .data
            .get(self.cursor..end)
            .ok_or_else(|| "data.pkl ended unexpectedly".to_string())?;
        self.cursor = end;
        Ok(value)
    }

    fn read_bytes_limited(&mut self, size: usize, name: &str) -> Result<&'a [u8], String> {
        if size > MAX_PICKLE_VALUE_BYTES {
            return Err(format!("{name} value exceeds the 1 MiB limit"));
        }
        self.read_bytes(size)
    }

    fn read_utf8(&mut self, size: usize, name: &str) -> Result<String, String> {
        let value = self.read_bytes_limited(size, name)?;
        String::from_utf8(value.to_vec()).map_err(|_| format!("{name} is not valid UTF-8"))
    }

    fn read_line(&mut self) -> Result<String, String> {
        let remaining = &self.data[self.cursor..];
        let end = remaining
            .iter()
            .position(|byte| *byte == b'\n')
            .ok_or_else(|| "pickle GLOBAL line is unterminated".to_string())?;
        if end > MAX_PICKLE_VALUE_BYTES {
            return Err("pickle GLOBAL line exceeds the 1 MiB limit".to_string());
        }
        let line = &remaining[..end];
        self.cursor += end + 1;
        String::from_utf8(line.to_vec()).map_err(|_| "pickle GLOBAL is not UTF-8".to_string())
    }

    fn remaining(&self) -> usize {
        self.data.len().saturating_sub(self.cursor)
    }
}

fn dict_pairs(values: Vec<Object>) -> Result<Vec<(Object, Object)>, String> {
    if values.len() % 2 != 0 {
        return Err("pickle dictionary has an unmatched key".to_string());
    }
    let mut result = Vec::with_capacity(values.len() / 2);
    let mut values = values.into_iter();
    while let Some(key) = values.next() {
        result.push((key, values.next().unwrap()));
    }
    Ok(result)
}

fn decode_signed_little_endian(bytes: &[u8]) -> Result<i64, String> {
    if bytes.len() > 8 {
        return Err("pickle integer exceeds the signed 64-bit preview limit".to_string());
    }
    if bytes.is_empty() {
        return Ok(0);
    }
    let negative = bytes.last().is_some_and(|byte| byte & 0x80 != 0);
    let mut padded = if negative { [0xff; 8] } else { [0_u8; 8] };
    padded[..bytes.len()].copy_from_slice(bytes);
    Ok(i64::from_le_bytes(padded))
}

fn object_complexity(root: &Object, limit: usize) -> usize {
    let mut count = 0usize;
    let mut stack = vec![root];
    while let Some(object) = stack.pop() {
        count = count.saturating_add(1);
        if count > limit {
            return count;
        }
        match object {
            Object::Tuple(values) | Object::List(values) | Object::Set(values) => {
                stack.extend(values);
            }
            Object::Dict(values) => {
                for (key, value) in values {
                    stack.push(key);
                    stack.push(value);
                }
            }
            Object::Persistent(value) => stack.push(value),
            Object::Call { callable, args } => {
                stack.push(callable);
                stack.push(args);
            }
            Object::Instance { class, state } => {
                stack.push(class);
                stack.push(state);
            }
            _ => {}
        }
    }
    count
}

#[derive(Default)]
struct TreeBuilder {
    nodes: Vec<RemoteTorchValueNode>,
    truncated: bool,
}

impl TreeBuilder {
    fn add_node(
        &mut self,
        parent_id: Option<u32>,
        key: String,
        object: &Object,
        depth: usize,
    ) -> Result<(), String> {
        if self.nodes.len() >= MAX_VALUE_NODES || depth > MAX_VALUE_DEPTH {
            self.truncated = true;
            return Ok(());
        }
        let id = u32::try_from(self.nodes.len()).map_err(|_| "value node id overflowed")?;
        let descriptor = describe_object(object);
        let children = object_children(object);
        self.nodes.push(RemoteTorchValueNode {
            id,
            parent_id,
            key,
            kind: descriptor.kind,
            type_name: descriptor.type_name,
            summary: truncate_summary(&descriptor.summary),
            child_count: children.len() as u64,
            dtype: descriptor
                .tensor
                .as_ref()
                .map(|tensor| tensor.dtype.clone()),
            shape: descriptor
                .tensor
                .as_ref()
                .map(|tensor| tensor.shape.clone())
                .unwrap_or_default(),
            stride: descriptor
                .tensor
                .as_ref()
                .map(|tensor| tensor.stride.clone())
                .unwrap_or_default(),
            storage_key: descriptor
                .tensor
                .as_ref()
                .map(|tensor| tensor.storage_key.clone()),
            storage_size: descriptor.tensor.as_ref().map(|tensor| tensor.storage_size),
            storage_offset: descriptor
                .tensor
                .as_ref()
                .map(|tensor| tensor.storage_offset),
            numel: descriptor.tensor.as_ref().and_then(|tensor| tensor.numel),
        });
        for (child_key, child) in children {
            self.add_node(Some(id), child_key, child, depth + 1)?;
        }
        Ok(())
    }
}

struct Description {
    kind: String,
    type_name: String,
    summary: String,
    tensor: Option<TensorDescriptor>,
}

#[derive(Clone)]
struct TensorDescriptor {
    dtype: String,
    shape: Vec<u64>,
    stride: Vec<u64>,
    storage_key: String,
    storage_size: u64,
    storage_offset: u64,
    numel: Option<u64>,
}

fn describe_object(object: &Object) -> Description {
    if let Some(tensor) = tensor_descriptor(object) {
        return Description {
            kind: "tensor".to_string(),
            type_name: "torch.Tensor".to_string(),
            summary: format!("{} ({})", tensor.dtype, format_shape(&tensor.shape)),
            tensor: Some(tensor),
        };
    }
    let (kind, type_name, summary) = match object {
        Object::Class { module, name } => ("class", "class", format!("{module}.{name}")),
        Object::Int(value) => ("scalar", "int", value.to_string()),
        Object::Float(value) => ("scalar", "float", value.to_string()),
        Object::String(value) => ("scalar", "str", value.clone()),
        Object::Bool(value) => ("scalar", "bool", value.to_string()),
        Object::None => ("scalar", "NoneType", "None".to_string()),
        Object::Bytes(size) => ("scalar", "bytes", format!("{size} bytes")),
        Object::Tuple(values) => ("tuple", "tuple", format!("{} items", values.len())),
        Object::List(values) => ("list", "list", format!("{} items", values.len())),
        Object::Dict(values) => ("dict", "dict", format!("{} entries", values.len())),
        Object::Set(values) => ("set", "set", format!("{} items", values.len())),
        Object::Persistent(value) => ("object", "persistent_id", object_summary(value)),
        Object::Call { callable, .. } => ("object", "reduce", callable_name(callable)),
        Object::Instance { class, .. } => ("object", "object", callable_name(class)),
        Object::Mark => ("unsupported", "mark", "MARK".to_string()),
    };
    Description {
        kind: kind.to_string(),
        type_name: type_name.to_string(),
        summary,
        tensor: None,
    }
}

fn object_children(object: &Object) -> Vec<(String, &Object)> {
    match object {
        Object::Dict(values) => values
            .iter()
            .map(|(key, value)| (object_key(key), value))
            .collect(),
        Object::Tuple(values) | Object::List(values) | Object::Set(values) => values
            .iter()
            .enumerate()
            .map(|(index, value)| (index.to_string(), value))
            .collect(),
        Object::Instance { state, .. } => match state.as_ref() {
            Object::Dict(values) => values
                .iter()
                .map(|(key, value)| (object_key(key), value))
                .collect(),
            value => vec![("state".to_string(), value)],
        },
        Object::Call { args, .. } if tensor_descriptor(object).is_none() => {
            vec![("args".to_string(), args)]
        }
        Object::Persistent(value) => vec![("id".to_string(), value)],
        _ => Vec::new(),
    }
}

fn tensor_descriptor(object: &Object) -> Option<TensorDescriptor> {
    let (callable, args) = as_call(object)?;
    let (module, name) = as_class(callable)?;
    if module == "torch._utils" && name == "_rebuild_parameter" {
        return as_sequence(args)?.first().and_then(tensor_descriptor);
    }
    if module == "torch._tensor" && name == "_rebuild_from_type_v2" {
        let wrapper = as_sequence(args)?;
        return wrapper.get(2).and_then(|args| {
            let callable = wrapper.first()?;
            tensor_descriptor(&Object::Call {
                callable: Box::new(callable.clone()),
                args: Box::new(args.clone()),
            })
        });
    }
    if module != "torch._utils" || (name != "_rebuild_tensor_v2" && name != "_rebuild_tensor") {
        return None;
    }
    let args = as_sequence(args)?;
    let storage = match args.first()? {
        Object::Persistent(storage) => as_sequence(storage)?,
        _ => return None,
    };
    let storage_marker = as_string(storage.first()?)?;
    if storage_marker != "storage" {
        return None;
    }
    let (_, storage_type) = as_class(storage.get(1)?)?;
    let storage_key = as_string(storage.get(2)?)?.to_string();
    let storage_size = as_u64(storage.get(4)?)?;
    let storage_offset = as_u64(args.get(1)?)?;
    let shape = as_u64_sequence(args.get(2)?)?;
    let stride = as_u64_sequence(args.get(3)?)?;
    let dtype = storage_dtype(storage_type).to_string();
    let numel = shape
        .iter()
        .try_fold(1_u64, |total, size| total.checked_mul(*size));
    Some(TensorDescriptor {
        dtype,
        shape,
        stride,
        storage_key,
        storage_size,
        storage_offset,
        numel,
    })
}

fn as_call(object: &Object) -> Option<(&Object, &Object)> {
    match object {
        Object::Call { callable, args } => Some((callable, args)),
        Object::Instance { class, state } => as_call(class).or_else(|| as_call(state)),
        _ => None,
    }
}

fn as_class(object: &Object) -> Option<(&str, &str)> {
    match object {
        Object::Class { module, name } => Some((module, name)),
        _ => None,
    }
}

fn as_sequence(object: &Object) -> Option<&[Object]> {
    match object {
        Object::Tuple(values) | Object::List(values) => Some(values),
        _ => None,
    }
}

fn as_string(object: &Object) -> Option<&str> {
    match object {
        Object::String(value) => Some(value),
        _ => None,
    }
}

fn as_u64(object: &Object) -> Option<u64> {
    match object {
        Object::Int(value) => u64::try_from(*value).ok(),
        _ => None,
    }
}

fn as_u64_sequence(object: &Object) -> Option<Vec<u64>> {
    as_sequence(object)?.iter().map(as_u64).collect()
}

fn storage_dtype(storage: &str) -> &str {
    match storage {
        "DoubleStorage" => "float64",
        "FloatStorage" => "float32",
        "HalfStorage" => "float16",
        "BFloat16Storage" => "bfloat16",
        "LongStorage" => "int64",
        "IntStorage" => "int32",
        "ShortStorage" => "int16",
        "CharStorage" => "int8",
        "ByteStorage" => "uint8",
        "BoolStorage" => "bool",
        "ComplexFloatStorage" => "complex64",
        "ComplexDoubleStorage" => "complex128",
        other => other.strip_suffix("Storage").unwrap_or(other),
    }
}

fn callable_name(object: &Object) -> String {
    match object {
        Object::Class { module, name } => format!("{module}.{name}"),
        Object::Call { callable, .. } => callable_name(callable),
        _ => object_summary(object),
    }
}

fn object_key(object: &Object) -> String {
    truncate_summary(&match object {
        Object::String(value) => value.clone(),
        Object::Int(value) => value.to_string(),
        Object::Float(value) => value.to_string(),
        Object::Bool(value) => value.to_string(),
        Object::None => "None".to_string(),
        other => object_summary(other),
    })
}

fn object_summary(object: &Object) -> String {
    describe_object(object).summary
}

fn format_shape(shape: &[u64]) -> String {
    let values = shape
        .iter()
        .map(u64::to_string)
        .collect::<Vec<_>>()
        .join(", ");
    format!("[{values}]")
}

fn truncate_summary(value: &str) -> String {
    let mut chars = value.chars();
    let prefix = chars.by_ref().take(MAX_SUMMARY_CHARS).collect::<String>();
    if chars.next().is_some() {
        format!("{prefix}...")
    } else {
        prefix
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_pickle_tree, Object, TreeBuilder};

    fn unicode(bytes: &mut Vec<u8>, value: &str) {
        bytes.push(b'X');
        bytes.extend_from_slice(&(value.len() as u32).to_le_bytes());
        bytes.extend_from_slice(value.as_bytes());
    }

    #[test]
    fn parses_nested_dictionary_scalars_without_executing_globals() {
        let mut data = vec![0x80, 2, b'}', b'('];
        unicode(&mut data, "epoch");
        data.extend_from_slice(&[b'K', 3]);
        unicode(&mut data, "args");
        data.extend_from_slice(&[b'}', b'(']);
        unicode(&mut data, "intraday_trade");
        data.extend_from_slice(&[0x89, b'u', b'u', b'.']);

        let tree = parse_pickle_tree(&data).unwrap();
        assert_eq!(tree.nodes[0].kind, "dict");
        assert!(tree
            .nodes
            .iter()
            .any(|node| node.key == "epoch" && node.summary == "3"));
        assert!(tree
            .nodes
            .iter()
            .any(|node| node.key == "intraday_trade" && node.summary == "false"));
    }

    #[test]
    fn keeps_reduce_calls_symbolic() {
        let data = b"\x80\x02cbuiltins\neval\nX\x03\x00\x00\x001+1\x85R.";
        let tree = parse_pickle_tree(data).unwrap();
        assert_eq!(tree.nodes[0].kind, "object");
        assert_eq!(tree.nodes[0].summary, "builtins.eval");
    }

    #[test]
    fn rejects_unknown_opcodes() {
        assert!(parse_pickle_tree(&[0x80, 2, 0xff])
            .unwrap_err()
            .contains("0xff"));
    }

    #[test]
    fn exposes_namespace_build_state_as_children() {
        let mut data = vec![0x80, 2, b'c'];
        data.extend_from_slice(b"argparse\nNamespace\n");
        data.extend_from_slice(&[b')', 0x81, b'}', b'(']);
        unicode(&mut data, "intraday_trade");
        data.extend_from_slice(&[0x89, b'u', b'b', b'.']);

        let tree = parse_pickle_tree(&data).unwrap();
        assert_eq!(tree.nodes[0].kind, "object");
        assert_eq!(tree.nodes[0].summary, "argparse.Namespace");
        assert!(tree
            .nodes
            .iter()
            .any(|node| node.key == "intraday_trade" && node.summary == "false"));
    }

    #[test]
    fn describes_rebuilt_tensor_without_reading_storage() {
        let tensor = Object::Call {
            callable: Box::new(Object::Class {
                module: "torch._utils".to_string(),
                name: "_rebuild_tensor_v2".to_string(),
            }),
            args: Box::new(Object::Tuple(vec![
                Object::Persistent(Box::new(Object::Tuple(vec![
                    Object::String("storage".to_string()),
                    Object::Class {
                        module: "torch".to_string(),
                        name: "FloatStorage".to_string(),
                    },
                    Object::String("7".to_string()),
                    Object::String("cpu".to_string()),
                    Object::Int(6),
                ]))),
                Object::Int(0),
                Object::Tuple(vec![Object::Int(2), Object::Int(3)]),
                Object::Tuple(vec![Object::Int(3), Object::Int(1)]),
                Object::Bool(false),
                Object::Dict(Vec::new()),
            ])),
        };
        let mut builder = TreeBuilder::default();
        builder
            .add_node(None, "weights".to_string(), &tensor, 0)
            .unwrap();

        assert_eq!(builder.nodes[0].kind, "tensor");
        assert_eq!(builder.nodes[0].dtype.as_deref(), Some("float32"));
        assert_eq!(builder.nodes[0].shape, vec![2, 3]);
        assert_eq!(builder.nodes[0].storage_key.as_deref(), Some("7"));
        assert_eq!(builder.nodes[0].storage_size, Some(6));
        assert_eq!(builder.nodes[0].numel, Some(6));
    }
}
