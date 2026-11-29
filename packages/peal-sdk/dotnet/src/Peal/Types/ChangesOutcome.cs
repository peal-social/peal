using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What asking for changes did: the post is a draft again, with the comment.
/// </summary>
[Serializable]
public record ChangesOutcome : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The approval request, now `changesRequested`.
    /// </summary>
    [JsonPropertyName("approval")]
    public required ApprovalRequest Approval { get; set; }

    /// <summary>
    /// The comment that says what to change.
    /// </summary>
    [JsonPropertyName("comment")]
    public required ReviewComment Comment { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
